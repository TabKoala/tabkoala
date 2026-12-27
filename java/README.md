# TabKoala

The browser for AI agents.

The TabKoala browser is not released yet. Once it is, the first `launch()` downloads it to `~/.tabkoala/browsers`, which all TabKoala packages share, and `TabKoala.install()` gets a newer version. Until then there is nothing to download: try the package with another Chromium-based browser, such as Google Chrome, by setting `TABKOALA_BROWSER_PATH` to its executable. It then behaves like that browser. Without the variable, starting the browser fails with an error.

The package is not published yet. Install it into your local Maven repository from a clone of https://github.com/TabKoala/tabkoala. On Windows, write `./mvnw.cmd` for `./mvnw`.

```sh
cd /path/to/tabkoala/java
./mvnw -q -B install
```

Then add the dependency:

```xml
<dependency>
  <groupId>com.tabkoala</groupId>
  <artifactId>tabkoala</artifactId>
  <version>0.1.0</version>
</dependency>
```

```java
import com.microsoft.playwright.Browser;
import com.microsoft.playwright.Page;
import com.tabkoala.TabKoala;

try (Browser browser = TabKoala.launch()) {
  Page page = browser.newPage();
  page.navigate("https://example.com");
  System.out.println(page.title());
}
```

`launch()` takes the options of Playwright's [`chromium().launch()`](https://playwright.dev/java/docs/api/class-browsertype#browser-type-launch) and returns a Playwright `Browser`. Closing it also stops Playwright. As in Playwright, the browser is headless unless you set `setHeadless(false)`. Unlike Playwright, new pages have the size of the browser window instead of a fixed 1280x720 viewport, unless you set `viewportSize`, `screenSize`, `deviceScaleFactor` or `isMobile`. Needs Java 8 or later. As in Playwright, use a browser only from the thread that started it.

`launchPersistentContext(userDataDir, options)` keeps logins and other data in that directory. It takes the arguments of Playwright's `chromium().launchPersistentContext()` and returns its `BrowserContext`, with the same viewport rule.

Errors of TabKoala are `TabKoalaException`, with a code such as `not_released` or `proxy_failed`. Errors of Playwright stay as they are.

## Cloud

The cloud is not open yet. It will run the browser on our server. You need an API key and your own proxy:

```java
import com.microsoft.playwright.Browser;
import com.microsoft.playwright.options.Proxy;
import com.tabkoala.TabKoala;

Browser browser = TabKoala.launch(new TabKoala.LaunchOptions()
    .setCloud(true)
    .setProxy(new Proxy("http://proxy.example.com:8080").setUsername("user").setPassword("password")));
```

`setProxy()` is the only other option that works with it. The key comes from `TABKOALA_API_KEY`, or from `tabkoala login`. `tabkoala login` is a command of the npm and PyPI packages. Closing the browser ends the session.

This package is open source under the MIT license. The TabKoala browser itself is not open source.

Website: https://tabkoala.com
Contact: hello@tabkoala.com
