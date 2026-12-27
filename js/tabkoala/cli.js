#!/usr/bin/env node
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const command = process.argv[2];

function openBrowser(url) {
  const [file, ...args] = { darwin: ["open"], win32: ["rundll32", "url.dll,FileProtocolHandler"] }[os.platform()] ?? ["xdg-open"];
  spawn(file, [...args, url], { stdio: "ignore", detached: true })
    // The address is printed too, so a browser that does not open is no failure.
    .on("error", () => {})
    .unref();
}

async function login() {
  const api = process.env.TABKOALA_API_URL ?? "https://api.tabkoala.com";
  const post = async (route, body) => {
    const reply = await fetch(api + route, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `tabkoala-js/${version}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (reply.status >= 500) throw new Error(`the server answered with status ${reply.status}`);
    return reply.json();
  };
  const start = await post("/auth/device/code", { client_id: "tabkoala-cli" });
  if (!start.device_code) throw new Error(start.error ?? "unexpected reply");
  if (new URL(start.verification_uri_complete).origin !== new URL(api).origin) throw new Error("unexpected sign-in address");
  console.log(
    `Open this page and check that it shows the code ${start.user_code}:\n${start.verification_uri_complete}\nWaiting for you to approve...`,
  );
  if (process.stdout.isTTY) openBrowser(start.verification_uri_complete);

  let wait = start.interval;
  const deadline = Date.now() + (start.expires_in ?? 900) * 1000;
  for (;;) {
    await sleep(wait * 1000);
    // A network that drops or a server that restarts is no reason to give up while the code is valid.
    const { key, error } = await post("/v1/login", { device_code: start.device_code }).catch((failure) => {
      if (Date.now() > deadline) throw failure;
      return { error: "authorization_pending" };
    });
    if (key) {
      const folder = path.join(os.homedir(), ".tabkoala");
      const file = path.join(folder, "key");
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      writeFileSync(file, `${key}\n`, { mode: 0o600 });
      chmodSync(file, 0o600); // An existing file keeps its old mode.
      console.log(`Signed in. Your API key is saved in ${file}`);
      return;
    }
    if (error === "slow_down") wait += 5;
    else if (error !== "authorization_pending")
      throw new Error({ access_denied: "you chose Cancel", expired_token: "the code expired" }[error] ?? error);
  }
}

function serveOptions() {
  /** @type {import("node:util").ParseArgsOptionsConfig} */
  const options = {
    help: { type: "boolean", short: "h", default: false },
    port: { type: "string", default: "9222" },
    headed: { type: "boolean", default: false },
  };
  const { values } = parseArgs({ args: process.argv.slice(3), options });
  const { help, port, headed } = /** @type {{ help: boolean, port: string, headed: boolean }} */ (values);
  if (help) {
    // What Python's argparse prints.
    console.log(`usage: tabkoala serve [-h] [--port PORT] [--headed]

options:
  -h, --help   show this help message and exit
  --port PORT
  --headed`);
    process.exit();
  }
  if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error("--port must be a number from 0 to 65535");
  return { port: Number(port), headless: !headed };
}

/** @param {{ port: number, headless: boolean }} options */
async function runServe(options) {
  const { serve } = await import("./index.js");
  const { browser, endpoint } = await serve(options);
  // Playwright closes the browser on SIGINT, SIGTERM and SIGHUP.
  const closed = new Promise((resolve) => browser.on("disconnected", resolve));
  console.log(`CDP endpoint: ${endpoint}\nPress Ctrl+C to stop.`);
  await closed;
}

if (command === "--version" || command === "-v") {
  console.log(version);
} else if (command === "doctor") {
  console.log(`tabkoala ${version}\nnode ${process.version}\nsystem ${os.platform()} ${os.release()} ${os.arch()}`);
} else if (command === "install") {
  const { install } = await import("./install.js");
  await install().then(
    (file) => console.error(`Installed: ${file}`),
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
} else if (command === "login") {
  await login().catch((error) => {
    console.error(`Sign-in failed: ${error.cause?.code ?? error.message}`);
    process.exitCode = 1;
  });
} else if (command === "serve") {
  let options;
  try {
    options = serveOptions();
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  await runServe(options).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
} else if (command === undefined || command === "--help" || command === "-h") {
  console.log(`tabkoala ${version}

The TabKoala browser is not released yet. To test with another Chromium-based browser,
set TABKOALA_BROWSER_PATH to its executable.

Usage:
  tabkoala --version   Print the version
  tabkoala install     Download the newest browser
  tabkoala login       Sign in with GitHub and save your API key
  tabkoala serve       Start the browser with a CDP endpoint on 127.0.0.1
      --port <number>    Default: 9222. 0 picks a free port
      --headed           Show the browser window
  tabkoala doctor      Print system details for a support request

https://tabkoala.com`);
} else {
  console.error(`Unknown command: ${command}. Run "tabkoala --help".`);
  process.exitCode = 2;
}
