// Starts "tabkoala" and "tabkoala-mcp" from one bin directory, and talks to the MCP server.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { windows } from "./processes.mjs";

/**
 * @typedef {import("node:child_process").ChildProcessWithoutNullStreams
 *   & { lines: AsyncIterator<string>, done: Promise<any[]>, log?: Promise<string> }} Started
 */

export function commands(bin) {
  // npm's commands on Windows are .cmd files, which hide the process that a signal must reach.
  const command = (name) =>
    windows && !existsSync(`${bin}/${name}.exe`) ? [process.execPath, `${bin}/../${name}/cli.js`] : [`${bin}/${name}`];
  return {
    run(name, args, env = process.env) {
      const [file, ...first] = command(name);
      return spawnSync(file, [...first, ...args], { env, encoding: "utf8" });
    },
    start(name, args, stdin = "ignore", { env = process.env, stderr = "inherit" } = {}) {
      const [file, ...first] = command(name);
      const stdio = /** @type {import("node:child_process").StdioOptions} */ ([stdin, "pipe", stderr]);
      const child = /** @type {Started} */ (spawn(file, [...first, ...args], { env, stdio, detached: !windows }));
      child.lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      child.done = once(child, "exit");
      return child;
    },
  };
}

/** Returns a function that sends one request to an MCP server and returns its result. */
export async function client(mcp) {
  let id = 0;
  const send = (message) => mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const call = async (method, params) => {
    send({ id: ++id, method, params });
    for (;;) {
      const { value, done } = await mcp.lines.next();
      assert.ok(!done, `tabkoala-mcp stopped during ${method}`);
      const reply = JSON.parse(value);
      if (reply.id === id) return reply.result;
    }
  };
  await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check", version: "0" } });
  send({ method: "notifications/initialized" });
  return call;
}
