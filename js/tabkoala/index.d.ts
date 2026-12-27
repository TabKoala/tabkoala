import type { Browser, BrowserContext, BrowserType, LaunchOptions } from "playwright-core";

/** What TabKoala itself throws. code names the error, and stays the same in every version and language. */
export class TabKoalaError extends Error {
  code: string;
  constructor(code: string, message: string, options?: ErrorOptions);
}

/** Run the browser in the cloud, through your own proxy. The cloud is not open yet. */
export interface CloudOptions {
  cloud: true;
  proxy: { server: string; username?: string; password?: string };
}

/** Start the browser. Takes the options of Playwright's chromium.launch() and returns its Browser. */
export function launch(options?: (LaunchOptions & { cloud?: false }) | CloudOptions): Promise<Browser>;

/** With userDataDir, the data stays there, and browser is the BrowserContext of it. */
export function serve(
  options: LaunchOptions & { port?: number; userDataDir: string },
): Promise<{ browser: BrowserContext; endpoint: string }>;
/** Start the browser with a CDP endpoint on 127.0.0.1. Port 0 picks a free port. Default: 9222. */
export function serve(options?: LaunchOptions & { port?: number }): Promise<{ browser: Browser; endpoint: string }>;

/** For tabkoala-mcp. The executable to start: the given one, TABKOALA_BROWSER_PATH, the installed one, or a new download. */
export function findBrowser(
  executablePath?: string,
  options?: { onProgress?: (percent: number) => void; signal?: AbortSignal },
): Promise<string>;

/** For tabkoala-mcp. Checks the options, and returns a function that starts a cloud session with them. */
export function prepareCloud(
  options: Omit<CloudOptions, "cloud">,
): () => Promise<{ connectUrl: string; end: () => Promise<unknown> }>;

/** Download the newest browser, unless it is there already, and return the path of its executable. */
export function install(): Promise<string>;

/** Takes the arguments of Playwright's chromium.launchPersistentContext() and returns its BrowserContext. */
export function launchPersistentContext(
  userDataDir: string,
  options?: Parameters<BrowserType["launchPersistentContext"]>[1],
): Promise<BrowserContext>;
