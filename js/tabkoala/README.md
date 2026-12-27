# TabKoala

The browser for AI agents.

The TabKoala browser is not released yet. Once it is, the first `launch()` downloads it to `~/.tabkoala/browsers`, which all TabKoala packages share, and `tabkoala install` gets a newer version. Until then there is nothing to download: try the package with another Chromium-based browser, such as Google Chrome, by setting `TABKOALA_BROWSER_PATH` to its executable. It then behaves like that browser. Without the variable, starting the browser fails with an error.

`tabkoala` is not published yet: on npm it is a placeholder (0.0.1). Install it from a clone of https://github.com/TabKoala/tabkoala, and run the command line tool as `npx tabkoala`:

```sh
npm install --install-links /path/to/tabkoala/js/tabkoala
```

```js
import { launch } from "tabkoala";

const browser = await launch();
const page = await browser.newPage();
await page.goto("https://example.com");
console.log(await page.title());
await browser.close();
```

`launch()` takes the options of Playwright's [`chromium.launch()`](https://playwright.dev/docs/api/class-browsertype#browser-type-launch) and returns a Playwright `Browser`. As in Playwright, the browser is headless unless you pass `headless: false`. Unlike Playwright, new pages have the size of the browser window instead of a fixed 1280x720 viewport, unless you set `viewport`, `screen`, `deviceScaleFactor` or `isMobile`. Needs Node.js 20 or later.

`launchPersistentContext(userDataDir, options)` keeps logins and other data in that directory. It takes the arguments of Playwright's `chromium.launchPersistentContext()` and returns its `BrowserContext`, with the same viewport rule. It does not work with `cloud`.

Errors of TabKoala are `TabKoalaError`, with a code such as `not_released` or `proxy_failed`. Errors of Playwright stay as they are.

## Cloud

The cloud is not open yet. It will run the browser on our server. You need an API key and your own proxy:

```js
const browser = await launch({
  cloud: true,
  proxy: { server: "http://proxy.example.com:8080", username: "user", password: "password" },
});
```

`proxy` is the only other option that works with it. The key comes from `TABKOALA_API_KEY`, or from `tabkoala login`. Closing the browser ends the session.

## Other languages

`tabkoala serve` starts the browser with a CDP endpoint on 127.0.0.1. Connect to it with any Playwright or CDP library.

```
tabkoala serve               # http://127.0.0.1:9222
tabkoala serve --port 0      # pick a free port and print it
tabkoala serve --headed      # show the browser window
```

Use the browser's existing context (`browser.contexts()[0]` in JavaScript). If you create a new one, turn off Playwright's fixed 1280x720 viewport yourself: `viewport: null` in JavaScript, `no_viewport=True` in Python, `ViewportSize.NoViewport` in C#, `setViewportSize(null)` in Java, `NoViewport` in Go. Websites can see that this size does not match the window.

Every program on your computer can use the endpoint while it is open. Press Ctrl+C to close the browser.

## Other commands

```
tabkoala login      # sign in with GitHub and save your API key
tabkoala install    # download the newest browser
tabkoala doctor     # print the system details needed for a support request
```

This package is open source under the MIT license. The TabKoala browser itself is not open source.

Website: https://tabkoala.com
Contact: hello@tabkoala.com
