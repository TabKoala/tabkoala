# TabKoala

The browser for AI agents.

The TabKoala browser is not released yet. Once it is, the first `launch()` downloads it to `~/.tabkoala/browsers`, which all TabKoala packages share, and `tabkoala install` gets a newer version. Until then there is nothing to download: try the package with another Chromium-based browser, such as Google Chrome, by setting `TABKOALA_BROWSER_PATH` to its executable. It then behaves like that browser. Without the variable, starting the browser fails with an error.

`tabkoala` is not published yet: on PyPI it is a placeholder (0.0.1). Install it in a virtual environment from a clone of https://github.com/TabKoala/tabkoala:

```sh
pip install /path/to/tabkoala/python/tabkoala
```

```python
from tabkoala import launch

with launch() as browser:
    page = browser.new_page()
    page.goto("https://example.com")
    print(page.title())
```

With asyncio:

```python
import asyncio
from tabkoala import launch_async


async def main():
    async with await launch_async() as browser:
        page = await browser.new_page()
        await page.goto("https://example.com")
        print(await page.title())


asyncio.run(main())
```

Both take the options of Playwright's [`chromium.launch()`](https://playwright.dev/python/docs/api/class-browsertype#browser-type-launch) and return a Playwright `Browser`. As in Playwright, the browser is headless unless you pass `headless=False`. Unlike Playwright, new pages have the size of the browser window instead of a fixed 1280x720 viewport, unless you set `viewport`, `screen`, `device_scale_factor` or `is_mobile`. Needs Python 3.10 or later.

`launch_persistent_context(user_data_dir, ...)` keeps logins and other data in that directory. It takes the arguments of Playwright's `chromium.launch_persistent_context()` and returns its `BrowserContext`, with the same viewport rule. With asyncio, use `launch_persistent_context_async()`. Neither works with `cloud`.

Errors of TabKoala are `TabKoalaError`, with a code such as `not_released` or `proxy_failed`. Errors of Playwright stay as they are.

## Cloud

The cloud is not open yet. It will run the browser on our server. You need an API key and your own proxy:

```python
browser = launch(
    cloud=True,
    proxy={
        "server": "http://proxy.example.com:8080",
        "username": "user",
        "password": "password",
    },
)
```

`proxy` is the only other option that works with it. The key comes from `TABKOALA_API_KEY`, or from `tabkoala login`. Closing the browser ends the session. `launch_async()` works the same way.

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
