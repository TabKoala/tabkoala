// Checks what tabkoala-mcp does before it has a browser. It starts no browser.
// Usage: node mcp-download.mjs <bin directory>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { client, commands } from "./commands.mjs";
import { windows } from "./processes.mjs";

const { run, start } = commands(process.argv[2]);
const system = `${process.platform}-${process.arch}`;
const work = mkdtempSync(path.join(os.tmpdir(), "tabkoala-mcp-download-"));

// The stand-in for the browser: a small program that ends at once with a text.
mkdirSync(`${work}/package`);
writeFileSync(`${work}/package/browser`, "#!/bin/sh\necho this is not a browser >&2\nexit 7\n");
chmodSync(`${work}/package/browser`, 0o755);
execFileSync(windows ? `${process.env.SystemRoot}\\System32\\tar.exe` : "tar", [
  "-czf",
  `${work}/package.tar.gz`,
  "-C",
  `${work}/package`,
  ".",
]);
const archive = readFileSync(`${work}/package.tar.gz`);
const sha256 = createHash("sha256").update(archive).digest("hex");

let released = true,
  silent = false,
  lists = 0,
  downloads = 0,
  rest;
const part = Math.ceil(archive.length * 0.43);
const server = http.createServer((request, response) => {
  if (request.url === "/browser.json") {
    lists++;
    if (silent) return;
    if (!released) return response.writeHead(404).end();
    const file = { url: `${base}/package`, sha256, size: archive.length, executable: "browser" };
    return response.end(JSON.stringify({ version: "1", files: { [system]: file } }));
  }
  downloads++;
  response.writeHead(200, { "content-length": archive.length });
  response.write(archive.subarray(0, part));
  rest = () => response.end(archive.subarray(part));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
const base = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;

function environment(name) {
  const home = `${work}/${name}`;
  mkdirSync(home);
  const { TABKOALA_BROWSER_PATH, ...inherited } = process.env;
  return { ...inherited, HOME: home, USERPROFILE: home, TABKOALA_DOWNLOAD_URL: `${base}/browser.json` };
}

/** @returns {Promise<[import("./commands.mjs").Started, () => Promise<string>]>} */
async function open(env) {
  const mcp = start("tabkoala-mcp", [], "pipe", { env, stderr: "pipe" });
  mcp.log = text(mcp.stderr);
  const call = await client(mcp);
  const navigate = async () =>
    JSON.stringify(await call("tools/call", { name: "browser_navigate", arguments: { url: "data:text/html,x" } }));
  return [mcp, navigate];
}

async function close(mcp, seconds = 30) {
  mcp.stdin.end();
  const ended = await Promise.race([mcp.done.then(() => true), sleep(seconds * 1000, false, { ref: false })]);
  assert.ok(ended, "tabkoala-mcp must end when the client closes, also during a download");
  return mcp.log;
}

const store = (env) => `${env.HOME}/.tabkoala/browsers`;
const contents = (env) => (existsSync(store(env)) ? readdirSync(store(env)) : []);
async function until(done, what) {
  for (const end = Date.now() + 30_000; !done(); await sleep(100)) assert.ok(Date.now() < end, what);
}

// The download starts with the server, and a tool call does not wait for it.
const first = environment("first");
let [mcp, navigate] = await open(first);
await until(() => downloads === 1, "the download must start without a tool call");
await sleep(1000);
assert.match(await navigate(), /is being downloaded \(4[0-9]%\). Try again in a minute\./);
rest();
await until(() => contents(first).includes("current.json"), "the download must finish");
// Windows cannot start the stand-in, and says so in other words.
assert.match(await navigate(), windows ? /spawn|executable|browserType/i : /this is not a browser/);
await close(mcp);
assert.equal(downloads, 1);

// A client that closes during the download leaves nothing behind.
const stopped = environment("stopped");
[mcp] = await open(stopped);
await until(() => downloads === 2, "the download must start");
await close(mcp);
assert.deepEqual(contents(stopped), []);

// The same for a list that never comes.
silent = true;
const count = lists;
[mcp] = await open(environment("silent"));
await until(() => lists > count, "the list must be asked for");
await close(mcp, 20);
silent = false;

released = false;
[mcp, navigate] = await open(environment("none"));
for (let i = 0; i < 2; i++) assert.match(await navigate(), /not released yet/);
await close(mcp);

// The options about the browser reach it, also when its own command line is all that can be seen.
if (!windows) {
  writeFileSync(`${work}/browser`, '#!/bin/sh\necho "started with: $*" >&2\nexit 7\n');
  chmodSync(`${work}/browser`, 0o755);
  for (const [args, extra] of /** @type {[string[], Record<string, string>][]} */ ([
    [["--proxy-server", "http://u:p@127.0.0.1:9", "--proxy-bypass", "x.test"], {}],
    [[], { PLAYWRIGHT_MCP_PROXY_SERVER: "127.0.0.1:9", PLAYWRIGHT_MCP_PROXY_BYPASS: "x.test" }],
  ])) {
    const env = { ...environment(`proxy-${args.length}`), ...extra };
    const mcp = start("tabkoala-mcp", ["--isolated", "--executable-path", `${work}/browser`, ...args], "pipe", {
      env,
      stderr: "pipe",
    });
    mcp.log = text(mcp.stderr);
    const call = await client(mcp);
    const reply = JSON.stringify(await call("tools/call", { name: "browser_navigate", arguments: { url: "data:text/html,x" } }));
    assert.match(reply, /--proxy-server=http:\/\/127\.0\.0\.1:9/);
    assert.match(reply, /--proxy-bypass-list=[^ ]*x\.test/);
    await close(mcp);
  }
}

for (const [index, [args, message]] of /** @type {[string[], string][]} */ ([
  [["--user-agent", "x"], "does not support --user-agent"],
  [["--viewport-size=800x600"], "does not support --viewport-size"],
  [["--device", "iPhone 15"], "does not support --device"],
  [["--config", "x.json"], "does not support --config"],
  [["--proxy-bypass", "x"], "needs --proxy-server"],
  [["--cloud", "--proxy-server", "http://h:1"], "do not work with --cloud: --proxy-server"],
  [["--isolated", "--user-data-dir", "x"], "not both"],
  [["--user-data-dir="], "needs a value"],
  [["--user-data-dir"], "needs a value"],
]).entries()) {
  const result = run("tabkoala-mcp", args, environment(`refused-${index}`));
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(message), result.stderr);
}

server.close();
server.closeAllConnections();
console.log("mcp download ok");
process.exit();
