// Checks the download of the browser with a list and a package on this computer. It starts no browser.
// CLIENT is the language of the command, as in the User-Agent: js, python, csharp, java or go.
// Usage: node install.mjs <command that installs> [-- <command that calls launch()>]
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";

const separator = process.argv.indexOf("--");
const command = process.argv.slice(2, separator < 0 ? undefined : separator);
const launch = separator < 0 ? null : process.argv.slice(separator + 1);
const windows = process.platform === "win32";
const system = `${process.platform}-${process.arch}`;
const work = mkdtempSync(path.join(os.tmpdir(), "tabkoala-install-"));

// The stand-in for the browser: a small program that ends at once with a text.
mkdirSync(`${work}/package/sub dir`, { recursive: true });
writeFileSync(`${work}/package/sub dir/browser`, "#!/bin/sh\necho this is not a browser >&2\nexit 7\n");
chmodSync(`${work}/package/sub dir/browser`, 0o755);
const tar = windows ? `${process.env.SystemRoot}\\System32\\tar.exe` : "tar";
execFileSync(tar, ["-czf", `${work}/package.tar.gz`, "-C", `${work}/package`, "."]);
const archive = readFileSync(`${work}/package.tar.gz`);
const sha256 = createHash("sha256").update(archive).digest("hex");

const garbage = "not a package";
let list,
  mode,
  downloads = 0,
  waiting = [];
const agents = new Set(),
  encodings = new Set();
const server = http.createServer((request, response) => {
  agents.add(request.headers["user-agent"]);
  if (request.url === "/moved.json") return response.writeHead(302, { location: "/browser.json" }).end();
  if (request.url === "/browser.json") {
    if (mode === "404") return response.writeHead(404).end("<html>");
    return response.end(JSON.stringify(list));
  }
  if (request.url === "/garbage") return response.end(garbage);
  if (request.url === "/redirect") return response.writeHead(302, { location: "/package" }).end();
  if (request.url !== "/package") return response.writeHead(404).end();
  downloads++;
  encodings.add(request.headers["accept-encoding"]);
  response.writeHead(200, { "content-length": archive.length });
  if (mode === "broken") return response.write(archive.subarray(0, 100), () => response.socket.destroy());
  if (mode !== "together") return response.end(archive);
  // Both programs get their download at the same time.
  waiting.push(response);
  if (waiting.length === 2) for (const each of waiting.splice(0)) each.end(archive);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
const base = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;

const entry = (change) => ({ url: `${base}/package`, sha256, size: archive.length, executable: "sub dir/browser", ...change });
const listOf = (change, version = "1.2.3") => ({ version, files: { [system]: entry(change) } });

function home(name) {
  const directory = `${work}/homes/${name}`;
  mkdirSync(directory, { recursive: true });
  return directory;
}

async function run(args, directory, extra = {}) {
  const { TABKOALA_BROWSER_PATH, ...inherited } = process.env;
  const env = { ...inherited, HOME: directory, USERPROFILE: directory, TABKOALA_DOWNLOAD_URL: `${base}/browser.json`, ...extra };
  const child = spawn(args[0], args.slice(1), { env, stdio: ["ignore", "pipe", "pipe"] });
  const [stdout, stderr, code] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    new Promise((resolve) => child.on("close", resolve)),
  ]);
  return { code, stdout, stderr };
}

const store = (directory) => `${directory}/.tabkoala/browsers`;
const contents = (directory) => (existsSync(store(directory)) ? readdirSync(store(directory)).sort() : []);
// The browser directories have a random part.
const names = (directory) => contents(directory).map((name) => name.replace(/-[^-]+$/, ""));
const current = (directory) => JSON.parse(readFileSync(`${store(directory)}/current.json`, "utf8"));

async function succeeds(directory, version = "1.2.3") {
  const result = await run(command, directory);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, "", "nothing may go to stdout");
  const { executable, ...rest } = current(directory);
  assert.deepEqual(rest, { version });
  assert.ok(executable.startsWith(`${version}-`) && executable.endsWith("/sub dir/browser"), executable);
  assert.ok(existsSync(`${store(directory)}/${executable}`));
  assert.ok(!existsSync(`${store(directory)}/${executable.split("/")[0]}/download.tar.gz`));
}

async function fails(name, message, change, extra) {
  const directory = home(name);
  if (change) list = change;
  const result = await run(command, directory, extra);
  assert.notEqual(result.code, 0, `${name} must fail`);
  assert.equal(result.stdout, "", "nothing may go to stdout");
  assert.ok(result.stderr.includes(message), `${name}: ${result.stderr}`);
  assert.deepEqual(contents(directory), [], `${name} must leave nothing behind`);
}

const good = home("good");
list = listOf();
await succeeds(good);
assert.deepEqual(names(good), ["1.2.3", "current.json"]);
// The website refuses the default names of some HTTP libraries.
assert.deepEqual([...agents], [`tabkoala-${process.env.CLIENT}/0.1.0`]);
// A second time, nothing is downloaded. A newer version is, also after a redirect, and the old one stays.
const before = downloads;
await succeeds(good);
assert.equal(downloads, before);
list = listOf({ url: `${base}/redirect` }, "1.10.0");
await succeeds(good, "1.10.0");
assert.deepEqual(names(good), ["1.10.0", "1.2.3", "current.json"]);

// An unfinished download that has not changed for an hour is removed by the next install. Nothing else is.
for (const [name, file, age] of /** @type {[string, string, number][]} */ ([
  ["9-old", "download.tar.gz", 2],
  ["9-new", "download.tar.gz", 0],
  ["9-other", "kept", 2],
])) {
  mkdirSync(`${store(good)}/${name}`);
  writeFileSync(`${store(good)}/${name}/${file}`, "x");
  const time = new Date(Date.now() - age * 3_600_000);
  utimesSync(`${store(good)}/${name}/${file}`, time, time);
}
await succeeds(good, "1.10.0");
assert.deepEqual(
  contents(good).filter((name) => name.startsWith("9-")),
  ["9-new", "9-other"],
);

// A damaged current.json counts as nothing installed.
for (const damaged of ["{", '{"executable":5}', "[]"]) {
  writeFileSync(`${store(good)}/current.json`, damaged);
  await succeeds(good, "1.10.0");
}
// size is only for the progress.
for (const [i, size] of [1, 1e12, "x", undefined].entries()) {
  list = listOf({ size }, `3.${i}`);
  await succeeds(home(`size-${i}`), `3.${i}`);
}
assert.deepEqual([...encodings], ["identity"]);

const bad = "is not valid";
mode = "404";
await fails("not released", "not released yet");
mode = undefined;
list = listOf();
await fails("moved list", "Could not download", undefined, { TABKOALA_DOWNLOAD_URL: `${base}/moved.json` });
for (const url of ["example.com/browser.json", "localhost:1/browser.json"]) {
  await fails(`address ${url.split("/")[0].replace(":", " ")}`, "Could not download", undefined, { TABKOALA_DOWNLOAD_URL: url });
}
await fails("other system", `no TabKoala browser for ${system} yet`, { version: "1", files: { "sunos-sparc": entry() } });
await fails("checksum", "checksum is wrong", listOf({ sha256: "0".repeat(64) }));
const paths = [
  ["dots", "../browser"],
  ["inner dots", "a/../../browser"],
  ["absolute", "/bin/sh"],
  ["backslash", "..\\browser"],
  ["drive", "C:/browser"],
  ["character", "brow$er"],
];
for (const [name, executable] of paths) await fails(name, bad, listOf({ executable }));
await fails("version", bad, listOf({}, "../1"));
await fails("other protocol", bad, listOf({ url: "ftp://example.com/x" }));
// Only a list on 127.0.0.1 may give an http address. localhost is not that.
await fails("plain http", bad, listOf(), { TABKOALA_DOWNLOAD_URL: `${base.replace("127.0.0.1", "localhost")}/browser.json` });
const garbageHash = createHash("sha256").update(garbage).digest("hex");
await fails(
  "damaged package",
  "Could not download",
  listOf({ url: `${base}/garbage`, sha256: garbageHash, size: garbage.length }),
);
await fails("no executable", bad, listOf({ executable: "browser" }));
await fails("executable is a directory", bad, listOf({ executable: "sub dir" }));
await fails("missing package", "Could not download", listOf({ url: `${base}/nothing` }));
mode = "broken";
await fails("broken off", "Could not download", listOf());

mode = "together";
list = listOf();
const two = home("together");
const count = downloads;
const results = await Promise.all([run(command, two), run(command, two)]);
for (const result of results) assert.equal(result.code, 0, result.stderr);
assert.equal(downloads, count + 2);
assert.deepEqual(names(two), ["1.2.3", "1.2.3", "current.json"]);
assert.ok(existsSync(`${store(two)}/${current(two).executable}`));
mode = undefined;

if (launch && !windows) {
  // launch() installs the browser and starts it. The stand-in ends at once.
  const first = home("launch");
  for (const downloaded of [1, 0]) {
    const start = downloads;
    const result = await run(launch, first);
    assert.match(result.stdout + result.stderr, /this is not a browser/);
    assert.equal(downloads, start + downloaded);
  }
}

server.close();
server.closeAllConnections();
console.log("install ok");
