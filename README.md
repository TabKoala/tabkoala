# TabKoala

**The browser for AI agents.**

Your agent or script gets a real Chromium browser of its own. Drive it with Playwright in JavaScript, Python, C#, Java or Go, or connect it to Claude Code and other AI apps over MCP.

## Where it stands

This is an early preview.

- The TabKoala browser is not released yet. Until then, set `TABKOALA_BROWSER_PATH` to another Chromium-based browser, such as Google Chrome. TabKoala then behaves like that browser.
- The packages are not published yet. On npm and PyPI, `tabkoala` and `tabkoala-mcp` are placeholders (0.0.1).
- The cloud option is not open yet.

## Install

From a clone, until the packages are published. Run `pip` in a virtual environment. The last line names the Chromium-based browser that stands in for the TabKoala browser, on macOS for example `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.

```sh
git clone https://github.com/TabKoala/tabkoala
npm install --install-links ./tabkoala/js/tabkoala
pip install ./tabkoala/python/tabkoala
export TABKOALA_BROWSER_PATH="/path/to/chrome"
```

[C#](csharp/README.md), [Java](java/README.md) and [Go](go/README.md) have their own instructions.

## Before the browser is released

With another browser in its place, TabKoala adds little to the Playwright library:

- New pages have the size of the browser window instead of a fixed 1280x720.
- `tabkoala serve` gives programs in other languages a CDP endpoint.

The reason to use TabKoala is its browser, which is not released yet.

## Example

```js
import { launch } from "tabkoala";

const browser = await launch();
const page = await browser.newPage();
await page.goto("https://example.com");
console.log(await page.title());
await browser.close();
```

`launch()` returns a Playwright `Browser`, so everything after that is [Playwright](https://playwright.dev). More in [JavaScript](js/tabkoala/README.md), [Python](python/tabkoala/README.md), the [MCP server](js/tabkoala-mcp/README.md), the [Claude Code plugin](plugin/README.md) and the [examples](examples/README.md).

## License

[MIT](LICENSE). The TabKoala browser itself is not open source.

https://tabkoala.com, hello@tabkoala.com
