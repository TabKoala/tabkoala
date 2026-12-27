# TabKoala

The browser for AI agents.

The TabKoala browser is not released yet. Once it is, the first `Launch()` downloads it to `~/.tabkoala/browsers`, which all TabKoala packages share, and `tabkoala.Install()` gets a newer version. Until then there is nothing to download: try the package with another Chromium-based browser, such as Google Chrome, by setting `TABKOALA_BROWSER_PATH` to its executable. It then behaves like that browser. Without the variable, starting the browser fails with an error.

The module is not published yet. Use it from a clone of https://github.com/TabKoala/tabkoala. Save the code below as `main.go`, then run:

```sh
go mod init hello
go mod edit -replace github.com/TabKoala/tabkoala/go=/path/to/tabkoala/go
go mod tidy
go run .
```

```go
package main

import (
	"fmt"
	"log"

	tabkoala "github.com/TabKoala/tabkoala/go"
)

func main() {
	browser, err := tabkoala.Launch()
	if err != nil {
		log.Fatal(err)
	}
	defer browser.Close()
	page, err := browser.NewPage()
	if err != nil {
		log.Fatal(err)
	}
	if _, err = page.Goto("https://example.com"); err != nil {
		log.Fatal(err)
	}
	fmt.Println(page.Title())
}
```

`Launch()` takes `LaunchOptions`, which contains the options of [playwright-go](https://github.com/mxschmitt/playwright-go)'s [`Chromium.Launch()`](https://pkg.go.dev/github.com/mxschmitt/playwright-go#BrowserType), and returns its `Browser`. Closing it also stops Playwright. As in Playwright, the browser is headless unless you set `Headless: playwright.Bool(false)`. Unlike Playwright, new pages have the size of the browser window instead of a fixed 1280x720 viewport, unless you set `Viewport`, `Screen`, `DeviceScaleFactor` or `IsMobile`. Needs Go 1.22 or later.

`LaunchPersistentContext(userDataDir, options)` keeps logins and other data in that directory. It takes the arguments of Playwright's `Chromium.LaunchPersistentContext()` and returns its `BrowserContext`, with the same viewport rule.

The first call downloads the Playwright driver and Node.js, but no browser, to your cache directory.

Errors of TabKoala are `*tabkoala.Error`, with a code such as `not_released` or `proxy_failed`. Errors of Playwright stay as they are.

## Cloud

The cloud is not open yet. It will run the browser on our server. You need an API key and your own proxy:

```go
browser, err := tabkoala.Launch(tabkoala.LaunchOptions{
	Cloud: true,
	BrowserTypeLaunchOptions: playwright.BrowserTypeLaunchOptions{Proxy: &playwright.Proxy{
		Server:   "http://proxy.example.com:8080",
		Username: playwright.String("user"),
		Password: playwright.String("password"),
	}},
})
```

`Proxy` is the only other option that works with it. The key comes from `TABKOALA_API_KEY`, or from `tabkoala login`. `tabkoala login` is a command of the npm and PyPI packages. Closing the browser ends the session.

This package is open source under the MIT license. The TabKoala browser itself is not open source.

Website: https://tabkoala.com
Contact: hello@tabkoala.com
