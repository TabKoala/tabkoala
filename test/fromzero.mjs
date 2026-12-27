// From nothing to the first page, with the example of each README. The browser of TABKOALA_BROWSER_PATH stands in for
// TabKoala: it is packed, offered by a list on this computer, and downloaded by each language into its own home directory.
// Usage: node fromzero.mjs <directory> <name> <command...> -- <name> <command...> ...
// <directory>/<name>.seconds says how long installing the package of that language took.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { text } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";

const [work, ...rest] = process.argv.slice(2);
const checks = [[]];
for (const item of rest) item === "--" ? checks.push([]) : checks.at(-1).push(item);
const windows = process.platform === "win32";
const browser = realpathSync(process.env.TABKOALA_BROWSER_PATH);

const app = browser.indexOf(".app/");
const [folder, content] =
  app >= 0 ? [path.dirname(browser.slice(0, app + 4)), path.basename(browser.slice(0, app + 4))] : [path.dirname(browser), "."];
const executable = app >= 0 ? browser.slice(folder.length + 1) : path.basename(browser);
const packed = `${work}/browser.tar.gz`;
let seconds = Date.now();
const tar = windows ? `${process.env.SystemRoot}\\System32\\tar.exe` : "tar";
execFileSync(tar, ["-czf", packed, "--exclude=Installer", "-C", folder, content], { stdio: ["ignore", "inherit", "inherit"] });
const hash = createHash("sha256");
await pipeline(createReadStream(packed), hash);
const sha256 = hash.digest("hex"),
  size = statSync(packed).size;
console.log(`from nothing: packed the browser, ${Math.round(size / 1e6)} MB, in ${Math.round((Date.now() - seconds) / 1000)} s`);

let downloads = 0;
const server = http.createServer((request, response) => {
  if (request.url === "/browser.json") {
    const file = { url: `${base}/package`, sha256, size, executable };
    return response.end(JSON.stringify({ version: "1", files: { [`${process.platform}-${process.arch}`]: file } }));
  }
  downloads++;
  response.writeHead(200, { "content-length": size });
  createReadStream(packed).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
const base = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;

async function run(command, env) {
  const child = spawn(command[0], command.slice(1), { env, stdio: ["ignore", "pipe", "pipe"], timeout: 600_000 });
  const [stdout, stderr, code] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    new Promise((resolve, reject) => child.on("error", reject).on("close", resolve)),
  ]);
  assert.equal(code, 0, stdout + stderr);
  assert.match(stdout, /Example Domain/, stderr);
}

const late = [];
for (const [name, ...command] of checks) {
  const home = `${work}/home-${name}`;
  mkdirSync(home);
  // Without these, Chrome on Windows does not find its own default data directory, and then takes every one for it.
  if (windows) for (const name of ["Local", "Roaming"]) mkdirSync(`${home}/AppData/${name}`, { recursive: true });
  const { TABKOALA_BROWSER_PATH, ...inherited } = process.env;
  const env = { ...inherited, HOME: home, USERPROFILE: home, TABKOALA_DOWNLOAD_URL: `${base}/browser.json` };
  const installing = Number(readFileSync(`${work}/${name}.seconds`, "utf8"));
  const before = downloads;
  seconds = Date.now();
  await run(command, env);
  const first = Math.round((Date.now() - seconds) / 1000);
  assert.equal(downloads, before + 1);
  // The second start must not need the list.
  seconds = Date.now();
  await run(command, { ...env, TABKOALA_DOWNLOAD_URL: "http://127.0.0.1:1/wrong" });
  assert.equal(downloads, before + 1);
  console.log(
    `from nothing: ${name}: ${installing} s to install the package, ${first} s for the first page with the download, ${Math.round((Date.now() - seconds) / 1000)} s the second time`,
  );
  if (installing + first > 300) late.push(name);
}
if (late.length) console.log(`from nothing: MORE THAN 5 MINUTES: ${late.join(", ")}`);

server.close();
server.closeAllConnections();
console.log("from nothing ok");
