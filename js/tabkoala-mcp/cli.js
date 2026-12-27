#!/usr/bin/env node
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { findBrowser, prepareCloud, serve } from "tabkoala";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const args = process.argv.slice(2);

// Connects one WebSocket client to a new browser, and returns after that browser has ended.
async function forward(start, request, socket, head) {
  let session, browser;
  try {
    session = await start();
    const { protocol, hostname: host, port, pathname, search, host: address } = new URL(session.connectUrl);
    const secure = protocol === "wss:";
    browser = secure ? tls.connect({ host, port: Number(port || 443), servername: host }) : net.connect(Number(port || 80), host);
    await once(browser, secure ? "secureConnect" : "connect").catch(() => {
      throw new Error("Could not connect to the cloud browser.");
    });
    // "close" follows every error and ends the other side.
    browser.on("error", () => {});
    // A browser that crashes must not leave the client waiting. pipe() ends the other side only after a clean end.
    browser.on("close", () => socket.destroy());
    const headers = Object.entries({ ...request.headers, host: address }).map(([name, value]) => `${name}: ${value}\r\n`);
    browser.write(`GET ${pathname}${search} HTTP/1.1\r\n${headers.join("")}\r\n`);
    browser.write(head);
    socket.pipe(browser).pipe(socket);
    if (!socket.destroyed) await new Promise((resolve) => socket.on("close", resolve));
  } catch (error) {
    // The Playwright MCP server passes this text on to the agent.
    console.error(error.message);
    socket.end(
      `HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(error.message)}\r\n\r\n${error.message}`,
    );
  } finally {
    browser?.destroy();
    await session?.end();
  }
}

// The Playwright MCP server connects here when the agent first needs a browser, and again after the agent closed it.
// So no browser runs, and no cloud time is used, before that. It also never sees the real address, which it would put
// into error messages.
async function relay(start, env) {
  const token = randomBytes(16).toString("hex");
  let last = Promise.resolve();
  const server = createServer().on("upgrade", (request, socket, head) => {
    // A client that goes away needs no answer.
    socket.on("error", () => {});
    if (request.url !== `/?token=${token}`) return socket.destroy();
    // There is one browser at a time, so the one before must have ended.
    last = last.then(() => forward(start, request, socket, head));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  return {
    // In the environment, other users of this computer cannot read it. The time limit is longer than a session takes to start.
    env: {
      ...env,
      PLAYWRIGHT_MCP_CDP_ENDPOINT: `ws://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}/?token=${token}`,
      PLAYWRIGHT_MCP_CDP_TIMEOUT: "120000",
    },
    close: () => {
      server.close();
      return last;
    },
  };
}

// The Playwright MCP server connects to a browser that is already running, so it would silently drop every option about
// how to start one, and a proxy that is dropped shows the user's own address. So only these go to it.
const PASSED_ON = new Set([
  "--allow-unrestricted-file-access",
  "--allowed-hosts",
  "--allowed-origins",
  "--bind",
  "--blocked-origins",
  "--caps",
  "--codegen",
  "--console-level",
  "--file-paths",
  "--host",
  "--idle-timeout",
  "--ignore-roots",
  "--image-responses",
  "--init-page",
  "--init-script",
  "--no-webmcp",
  "--output-dir",
  "--output-max-size",
  "--port",
  "--redact-url-params",
  "--save-session",
  "--secrets",
  "--snapshot-boxes",
  "--snapshot-mode",
  "--test-id-attribute",
  "--timeout-action",
  "--timeout-navigation",
  "--timeout-settle",
]);

const FLAGS = ["cloud", "headed", "headless", "isolated", "sandbox", "no-sandbox"];
const VALUED = ["user-data-dir", "executable-path", "proxy-server", "proxy-bypass"];
const BROWSER_VARIABLES = [...FLAGS, ...VALUED].map((name) => `PLAYWRIGHT_MCP_${name.toUpperCase().replaceAll("-", "_")}`);

// Variables with no option of the same name, which change nothing about the browser.
const HARMLESS_VARIABLES = ["extension-token", "ping-timeout-ms", "secrets-file", "webmcp"];

// The Playwright MCP server would read these in place of the arguments.
function readEnvironment(environment) {
  const given = {};
  for (const [variable, value] of Object.entries(environment)) {
    if (!variable.startsWith("PLAYWRIGHT_MCP_") || !value) continue;
    const name = variable.slice("PLAYWRIGHT_MCP_".length).toLowerCase().replaceAll("_", "-");
    if (VALUED.includes(name)) given[name] = value;
    else if (FLAGS.includes(name)) given[name] = value !== "false" && value !== "0";
    else if (!PASSED_ON.has(`--${name}`) && !HARMLESS_VARIABLES.includes(name))
      throw new Error(`tabkoala-mcp does not support ${variable}. Unset it.`);
  }
  return given;
}

// An argument wins over the variable.
function readOptions(args, environment) {
  const given = readEnvironment(environment);
  const passed = [];
  for (let i = 0; i < args.length; i++) {
    const [option, ...rest] = args[i].split("=");
    const name = option.slice(2);
    if (FLAGS.includes(name)) given[name] = true;
    else if (VALUED.includes(name)) {
      given[name] = rest.length ? rest.join("=") : (args[++i] ?? "");
    } else if (!args[i].startsWith("-") || PASSED_ON.has(option)) passed.push(args[i]);
    else throw new Error(`tabkoala-mcp does not support ${option}, because it starts the browser itself.`);
  }
  const empty = VALUED.find((name) => given[name] === "");
  if (empty) throw new Error(`--${empty} needs a value.`);
  return { given, passed };
}

// --proxy-server is one address, with the user name and password in it. Playwright takes them apart.
function proxyOption(server, bypass) {
  if (!server) {
    if (bypass) throw new Error("--proxy-bypass needs --proxy-server.");
    return undefined;
  }
  const url = new URL(server.includes("://") ? server : `http://${server}`);
  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  return { server: `${url.protocol}//${url.host}`, bypass, ...(username && { username, password }) };
}

async function cloud(given) {
  const refused = Object.keys(given).filter((name) => name !== "cloud" && name !== "isolated");
  if (refused.length) throw new Error(`These options do not work with --cloud: ${refused.map((name) => `--${name}`).join(", ")}`);
  const { TABKOALA_PROXY, TABKOALA_API_KEY, ...env } = process.env;
  if (!TABKOALA_PROXY)
    throw new Error(
      "The cloud needs your own proxy. Set TABKOALA_PROXY to its address, for example http://user:password@host:port",
    );
  return relay(prepareCloud({ proxy: { server: TABKOALA_PROXY } }), env);
}

async function local(given) {
  if (given.isolated && given["user-data-dir"]) throw new Error("Use --isolated or --user-data-dir, not both.");
  const userDataDir = given.isolated
    ? undefined
    : path.resolve(given["user-data-dir"] ?? path.join(os.homedir(), ".tabkoala", "mcp"));
  const options = {
    headless: !given.headed,
    proxy: proxyOption(given["proxy-server"], given["proxy-bypass"]),
    ...((given.sandbox || given["no-sandbox"]) && { chromiumSandbox: !given["no-sandbox"] }),
  };
  // The download starts at once, so that it is done, or well on its way, when the agent first needs the browser.
  const stop = new AbortController();
  let percent = 0,
    executable,
    failure,
    download,
    started;
  const fetchBrowser = () => {
    failure = undefined;
    percent = 0;
    let began;
    started = new Promise((resolve) => (began = resolve));
    const onProgress = (value) => {
      percent = value;
      began();
    };
    download = findBrowser(given["executable-path"], { onProgress, signal: stop.signal }).then(
      (found) => (executable = found),
      (error) => (failure = error),
    );
  };
  fetchBrowser();
  const start = async () => {
    // A tool call cannot wait for a download: the client gives up. It only waits to learn whether there is one, and
    // the list of browsers can take some seconds. unref() so that the timer does not keep the program running.
    await Promise.race([download, started, new Promise((resolve) => setTimeout(resolve, 10_000).unref())]);
    if (failure) {
      const error = failure;
      fetchBrowser();
      throw error;
    }
    if (!executable) throw new Error(`The TabKoala browser is being downloaded (${percent}%). Try again in a minute.`);
    const { browser, endpoint } = await serve({ ...options, port: 0, executablePath: executable, userDataDir }).catch((error) => {
      // Chrome refuses a data directory that another browser is using. On Windows it only ends, with exit code 21.
      if (!userDataDir || !/ProcessSingleton|SingletonLock|existing browser session|exitCode=21\b/i.test(error.message))
        throw error;
      throw new Error(`Another browser is using ${userDataDir}. Close it, or start tabkoala-mcp with --isolated.`);
    });
    const { webSocketDebuggerUrl } = await (await fetch(`${endpoint}/json/version`)).json();
    return { connectUrl: webSocketDebuggerUrl, end: () => browser.close() };
  };
  const server = await relay(start, process.env);
  const close = () => {
    stop.abort();
    return Promise.all([server.close(), download]);
  };
  return { env: server.env, close };
}

async function run() {
  const { given, passed } = readOptions(args, process.env);
  const browser = await (given.cloud ? cloud(given) : local(given));
  const cli = path.join(path.dirname(createRequire(import.meta.url).resolve("playwright-core/package.json")), "cli.js");
  // The Playwright MCP server talks to the client directly over the inherited stdio.
  // It sets a fixed viewport for a headless browser. Without that, the page has the size of its window.
  const server = spawn(process.execPath, [cli, "mcp", ...passed], {
    stdio: "inherit",
    // What these say is already in the browser that the server connects to.
    env: {
      ...Object.fromEntries(Object.entries(browser.env).filter(([name]) => !BROWSER_VARIABLES.includes(name))),
      PLAYWRIGHT_MCP_HEADLESS: "false",
    },
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => server.kill());
  try {
    [process.exitCode] = await once(server, "exit");
  } finally {
    await browser.close();
  }
}

if (args.includes("--version")) {
  console.log(version);
} else if (args.includes("--help") || args.includes("-h")) {
  console.log(`tabkoala-mcp ${version}

Starts the browser and connects the Playwright MCP server to it over stdio.

  --headed                  Show the browser window
  --user-data-dir <path>    Where the browser keeps its data. Default: ~/.tabkoala/mcp
  --isolated                Keep no data: start fresh every time
  --proxy-server <proxy>    Send the browser's traffic through this proxy
  --proxy-bypass <domains>  Domains that do not use the proxy
  --executable-path <path>  Start this browser
  --sandbox, --no-sandbox   Turn the sandbox of the browser on or off
  --cloud                   Use a cloud browser, through the proxy in TABKOALA_PROXY. The cloud is not open yet

Options of the Playwright MCP server that are about pages and output work too. The others stop the server, because
it could not apply them: https://playwright.dev/docs/getting-started-mcp`);
} else {
  await run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
