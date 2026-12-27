import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";
import { prepareCloud } from "./cloud.js";
import { TabKoalaError } from "./errors.js";
import { findBrowser, install } from "./install.js";

export { findBrowser, install, prepareCloud, TabKoalaError };

// Playwright's own default is a fixed 1280x720 viewport, which does not match the window or the screen.
function withViewport(options) {
  const fixed = [options.viewport, options.screen, options.deviceScaleFactor, options.isMobile].some(
    (value) => value !== undefined,
  );
  return fixed ? options : { ...options, viewport: null };
}

async function launchCloud(options) {
  const { connectUrl, end } = await prepareCloud(options)();
  // Playwright's own error can contain the address, which lets anyone use the session.
  const browser = await chromium.connectOverCDP(connectUrl).catch(() => null);
  if (!browser) {
    await end();
    throw new TabKoalaError("connect_failed", "Could not connect to the cloud browser.");
  }
  const close = browser.close.bind(browser);
  let ended;
  browser.close = async (options) => {
    try {
      await close(options);
    } finally {
      ended ??= end();
      await ended;
    }
  };
  return browser;
}

/** Start the browser. Takes the options of Playwright's chromium.launch() and returns its Browser. */
export async function launch({ cloud, ...options } = {}) {
  const browser = await (cloud
    ? launchCloud(options)
    : chromium.launch({ ...options, executablePath: await findBrowser(options.executablePath) }));
  // browser.newPage() goes through newContext() too.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (context = {}) => newContext(withViewport(context));
  return browser;
}

/** Takes the arguments of Playwright's chromium.launchPersistentContext() and returns its BrowserContext. */
export async function launchPersistentContext(userDataDir, { cloud, ...options } = {}) {
  if (cloud) throw new TabKoalaError("unsupported_option", "launchPersistentContext() cannot use the cloud. Use launch().");
  return chromium.launchPersistentContext(userDataDir, {
    ...withViewport(options),
    executablePath: await findBrowser(options.executablePath),
  });
}

/** Start the browser with a CDP endpoint on 127.0.0.1. Port 0 picks a free port. */
export async function serve({ port = 9222, userDataDir, ...options } = {}) {
  if (options.cloud) throw new TabKoalaError("unsupported_option", "serve() cannot use the cloud. Use launch().");
  // The browser keeps running without an endpoint when the port is taken, so check first.
  // Another process can still take the port before the browser does.
  const probe = createServer().listen(port, "127.0.0.1");
  await once(probe, "listening").catch(() => {
    throw new TabKoalaError("port_unavailable", `Port ${port} is not available.`);
  });
  port = probe.address().port;
  probe.close();

  const used = { ...options, args: [...(options.args ?? []), `--remote-debugging-port=${port}`] };
  // With a data directory, what is returned is its context. close() ends the browser in both cases.
  const browser = await (userDataDir ? launchPersistentContext(userDataDir, used) : launch(used));
  const endpoint = `http://127.0.0.1:${port}`;
  // About 30 seconds, the same as the launch limit of Playwright: a busy machine can need more than 5.
  for (let tries = 0; tries < 300; tries++) {
    try {
      await fetch(`${endpoint}/json/version`);
      return { browser, endpoint };
    } catch {
      await sleep(100);
    }
  }
  await browser.close();
  throw new TabKoalaError("no_cdp_endpoint", "The browser did not open its CDP endpoint.");
}
