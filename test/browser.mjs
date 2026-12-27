// Checks "tabkoala serve" or "tabkoala-mcp" from one bin directory.
// Usage: MARK=<text in the command line of this run's processes> node browser.mjs <bin directory> serve|mcp
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { client, commands } from "./commands.mjs";
import { find, noneLeft, windows } from "./processes.mjs";

const [bin, group] = process.argv.slice(2);
const { run, start } = commands(bin);
// After SIGKILL the browser shuts down by itself, which can take over 10 seconds on a busy machine.
const seconds = 30;

function listening(port) {
  const [file, args, address] = {
    darwin: ["lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fn"], /(?<=^n).+/gm],
    linux: ["ss", ["-Hltn", `sport = :${port}`], /\S+(?= +\S+ *$)/gm],
    win32: ["netstat", ["-ano", "-p", "TCP"], new RegExp(`(?<=TCP +)\\S+:${port}(?= .*LISTENING)`, "g")],
  }[process.platform];
  return [...new Set(execFileSync(file, args, { encoding: "utf8" }).match(address))];
}

// Without a browser path and before the release, the command says why it cannot start.
// The MCP server starts anyway, see mcp-download.mjs.
const { TABKOALA_BROWSER_PATH, ...bare } = process.env;
if (group === "serve") {
  const { status, stderr } = run("tabkoala", ["serve", "--port", "0"], bare);
  assert.equal(status, 1);
  assert.equal(
    stderr.trim(),
    "The TabKoala browser is not released yet. To test with another Chromium-based browser, set TABKOALA_BROWSER_PATH to its executable.",
  );
}
for (const args of group === "serve" ? [["--port", "x"], ["--port", "65536"], ["--nope"]] : []) {
  assert.equal(run("tabkoala", ["serve", ...args]).status, 2);
}

// SIGINT goes to the whole process group, as Ctrl+C in a terminal does.
// Windows has no such signals: there Node.js ends the process at once for each of them.
/** @type {[NodeJS.Signals, boolean][]} */
const signals = windows
  ? [["SIGKILL", false]]
  : [
      ["SIGINT", true],
      ["SIGTERM", false],
      ["SIGKILL", false],
    ];
for (const [signal, all] of group === "serve" ? signals : []) {
  const server = start("tabkoala", ["serve", "--port", "0"]);
  const endpoint = (await server.lines.next()).value.replace("CDP endpoint: ", "");
  const port = new URL(endpoint).port;
  assert.deepEqual(listening(port), [`127.0.0.1:${port}`]);
  assert.ok(find(), "MARK must match the running browser");

  if (signal === signals[0][0]) {
    const second = run("tabkoala", ["serve", "--port", port]);
    assert.equal(second.stderr.trim(), `Port ${port} is not available.`);
    const browser = await chromium.connectOverCDP(endpoint);
    const page = await browser.contexts()[0].newPage();
    await page.goto("https://example.com");
    assert.equal(await page.title(), "Example Domain");
    await browser.close();
  }
  process.kill(all ? -server.pid : server.pid, signal);
  await server.done;
  await noneLeft(`tabkoala serve after ${signal}`, seconds);
}

// The MCP server keeps data under the home directory. One inside MARK also puts MARK on the browser's command line.
const home = `${process.env.MARK}home`;
const env = { ...process.env, HOME: home, USERPROFILE: home };
// Without these, Chrome on Windows does not find its own default data directory, and then takes every one for it.
if (windows) for (const name of ["Local", "Roaming"]) mkdirSync(`${home}/AppData/${name}`, { recursive: true });
const evaluate = async (call, code) =>
  JSON.stringify(await call("tools/call", { name: "browser_evaluate", arguments: { function: code } }));
const visit = async (call) => call("tools/call", { name: "browser_navigate", arguments: { url: "https://example.com" } });

if (group === "mcp") {
  // Data stays in the default directory, and a second session on it is told what to do.
  const first = start("tabkoala-mcp", [], "pipe", { env });
  const one = await client(first);
  await visit(one);
  await evaluate(one, "() => localStorage.setItem('check', 'kept')");
  const second = start("tabkoala-mcp", [], "pipe", { env });
  assert.match(JSON.stringify(await visit(await client(second))), /start tabkoala-mcp with --isolated/);
  for (const mcp of [second, first]) {
    mcp.stdin.end();
    await mcp.done;
  }
  await noneLeft("tabkoala-mcp after the first session", seconds);
  for (const [args, value] of /** @type {[string[], string][]} */ ([
    [[], "kept"],
    [["--isolated"], "null"],
  ])) {
    const mcp = start("tabkoala-mcp", args, "pipe", { env });
    const call = await client(mcp);
    await visit(call);
    assert.ok((await evaluate(call, "() => String(localStorage.getItem('check'))")).includes(value), `saved data with ${args}`);
    mcp.stdin.end();
    await mcp.done;
    await noneLeft(`tabkoala-mcp ${args}`, seconds);
  }
}

// An MCP client that closes stdin, one that only sends SIGTERM, and one that ends the process at once.
for (const stop of /** @type {("close" | NodeJS.Signals)[]} */ (
  group === "mcp" ? (windows ? ["close", "SIGKILL"] : ["close", "SIGTERM", "SIGKILL"]) : []
)) {
  const mcp = start("tabkoala-mcp", [], "pipe", { env });
  const call = await client(mcp);
  const result = await call("tools/call", { name: "browser_navigate", arguments: { url: "https://example.com" } });
  assert.match(JSON.stringify(result), /Page Title: Example Domain/);
  const size = await call("tools/call", {
    name: "browser_evaluate",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the page evaluates this text
    arguments: { function: "() => `${innerWidth}x${innerHeight}`" },
  });
  assert.doesNotMatch(JSON.stringify(size), /1280x720/, "the viewport must not be fixed");
  if (stop === "close") mcp.stdin.end();
  else mcp.kill(stop);
  await mcp.done;
  await noneLeft(`tabkoala-mcp after ${stop}`, seconds);
  // The Playwright MCP server must be gone too: nothing holds stdout open.
  while (!(await mcp.lines.next()).done);
}
console.log(`${bin} ${group} ok`);
