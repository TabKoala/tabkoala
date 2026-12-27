// Downloads the browser and remembers where it is. All TabKoala packages and apps share ~/.tabkoala/browsers.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { TabKoalaError } from "./errors.js";

const NOT_RELEASED =
  "The TabKoala browser is not released yet. To test with another Chromium-based browser, set TABKOALA_BROWSER_PATH to its executable.";
const FAILED = "Could not download the TabKoala browser. Try again, or set TABKOALA_BROWSER_PATH to a browser.";
const BAD_LIST = "The list of TabKoala browsers is not valid.";
const IDLE = 60_000; // A download fails after this long without data.
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

const folder = () => path.join(os.homedir(), ".tabkoala", "browsers");

// Gets a reply and hands it to use(). use() calls alive() for each piece of data.
async function get(url, redirect, use, signal, headers) {
  const stop = new AbortController();
  signal?.addEventListener("abort", () => stop.abort(), { once: true });
  if (signal?.aborted) stop.abort();
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(), IDLE);
  };
  alive();
  try {
    return await use(
      await fetch(url, { redirect, signal: stop.signal, headers: { "user-agent": `tabkoala-js/${version}`, ...headers } }),
      alive,
    );
  } finally {
    clearTimeout(timer);
  }
}

// The list is not trusted: everything that is used from it is checked here. Only a list on this computer may use http.
function read(list, local) {
  const system = `${process.platform}-${process.arch}`;
  if (typeof list?.version !== "string" || !/^\d+(\.\d+)*$/.test(list.version) || typeof list.files !== "object" || !list.files)
    throw new TabKoalaError("invalid_browser_list", BAD_LIST);
  if (!Object.hasOwn(list.files, system))
    throw new TabKoalaError("unsupported_system", `There is no TabKoala browser for ${system} yet.`);
  const { url, sha256, executable, size } = list.files[system] ?? {};
  if (
    typeof executable !== "string" ||
    !/^[\w ./-]+$/.test(executable) ||
    executable.startsWith("/") ||
    executable.includes("..")
  )
    throw new TabKoalaError("invalid_browser_list", BAD_LIST);
  const secure = typeof url === "string" && (url.startsWith("https://") || (local && url.startsWith("http://")));
  if (!secure || !/^[0-9a-f]{64}$/.test(sha256)) throw new TabKoalaError("invalid_browser_list", BAD_LIST);
  return { version: list.version, url, sha256, executable, size };
}

const isFile = (file) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * @param {{ url: string, sha256: string, size: any }} entry
 * @param {string} file
 * @param {{ onProgress?: (percent: number) => void, signal?: AbortSignal }} options
 */
async function download(entry, file, { onProgress, signal }) {
  const hash = createHash("sha256");
  try {
    await get(
      entry.url,
      "follow",
      async (reply, alive) => {
        if (!reply.ok) throw new TabKoalaError("download_failed", FAILED);
        let got = 0,
          shown = 0;
        await writeFile(
          file,
          (async function* () {
            for await (const chunk of reply.body) {
              alive();
              hash.update(chunk);
              got += chunk.length;
              const done = entry.size > 0 ? Math.min(100, Math.floor((got / entry.size) * 100)) : 0;
              onProgress?.(done);
              if (done >= shown + 10) {
                shown = done - (done % 10);
                process.stderr.write(`${shown}% `);
              }
              yield chunk;
            }
          })(),
        );
        if (shown) process.stderr.write("\n");
      },
      signal,
      { "accept-encoding": "identity" },
    ); // The checksum is of the bytes of the file.
  } catch (error) {
    throw new TabKoalaError("download_failed", FAILED, { cause: error });
  }
  if (hash.digest("hex") !== entry.sha256)
    throw new TabKoalaError("damaged_download", "The downloaded TabKoala browser is damaged: its checksum is wrong.");
}

function installed(home) {
  try {
    const { version, executable } = JSON.parse(readFileSync(path.join(home, "current.json"), "utf8"));
    const file = path.join(home, executable);
    if (isFile(file)) return { version, file };
  } catch {
    // Nothing is installed.
  }
}

// A program that was ended by force leaves its directory behind, with the unfinished download in it.
async function clean(home) {
  for (const name of readdirSync(home)) {
    const directory = path.join(home, name);
    const archive = path.join(directory, "download.tar.gz");
    let changed;
    try {
      changed = statSync(archive).mtimeMs;
    } catch {
      continue; // Not an unfinished download, or another program has removed it just now.
    }
    // What cannot be removed now is removed by a later install, or stays unused.
    if (Date.now() - changed >= 3_600_000) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

// An antivirus program on Windows can hold a file open for a moment, so a rename is tried again.
async function replace(from, to) {
  for (let tries = 0; ; tries++) {
    try {
      return renameSync(from, to);
    } catch (error) {
      if (tries === 20 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

async function newestList(address, signal) {
  try {
    return await get(
      address,
      "manual",
      async (reply) => {
        if (reply.status === 404) throw new TabKoalaError("not_released", NOT_RELEASED);
        if (!reply.ok) throw new TabKoalaError("download_failed", FAILED);
        return reply.json();
      },
      signal,
    );
  } catch (error) {
    throw error.message === NOT_RELEASED ? error : new TabKoalaError("download_failed", FAILED, { cause: error });
  }
}

/** Downloads the newest browser, unless it is there already, and returns the path of its executable. */
/** @param {{ onProgress?: (percent: number) => void, signal?: AbortSignal }} [options] */
export async function install(options = {}) {
  const address = process.env.TABKOALA_DOWNLOAD_URL || "https://tabkoala.com/browser.json";
  const list = await newestList(address, options.signal);
  const entry = read(list, new URL(address).hostname === "127.0.0.1");
  const home = folder();
  mkdirSync(home, { recursive: true });
  await clean(home);
  const old = installed(home);
  if (old?.version === entry.version) return old.file;

  // A new directory every time: nothing has to be renamed, and nothing of another program is in the way.
  const directory = mkdtempSync(path.join(home, `${entry.version}-`));
  const executable = path.join(directory, entry.executable);
  try {
    process.stderr.write(`Downloading TabKoala ${entry.version}...\n`);
    const archive = path.join(directory, "download.tar.gz");
    await download(entry, archive, options);
    // Git Bash has its own tar, which does not take paths with a drive letter.
    const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    await promisify(execFile)(tar, ["-xf", archive, "-C", directory]).catch((error) => {
      throw new TabKoalaError("download_failed", FAILED, { cause: error });
    });
    await rm(archive);
    if (!isFile(executable)) throw new TabKoalaError("invalid_browser_list", BAD_LIST);
    // Only this makes the new browser the one that starts.
    const current = path.join(home, `current-${path.basename(directory)}.tmp`);
    writeFileSync(
      current,
      JSON.stringify({ version: entry.version, executable: `${path.basename(directory)}/${entry.executable}` }),
    );
    await replace(current, path.join(home, "current.json"));
  } catch (error) {
    // The error of the download matters more than one of the removal.
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return executable;
}

/** The executable to start: the given one, TABKOALA_BROWSER_PATH, the installed one, or a new download. */
export async function findBrowser(executablePath, options) {
  return executablePath || process.env.TABKOALA_BROWSER_PATH || installed(folder())?.file || install(options);
}
