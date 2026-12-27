# TabKoala

The browser for AI agents.

The TabKoala browser is not released yet. Once it is, the first `LaunchAsync()` downloads it to `~/.tabkoala/browsers`, which all TabKoala packages share, and `TabKoalaBrowser.InstallAsync()` gets a newer version. Until then there is nothing to download: try the package with another Chromium-based browser, such as Google Chrome, by setting `TABKOALA_BROWSER_PATH` to its executable. It then behaves like that browser. Without the variable, starting the browser fails with an error.

The package is not published yet. Use the project from a clone of https://github.com/TabKoala/tabkoala:

```sh
dotnet new console
dotnet add reference /path/to/tabkoala/csharp/TabKoala.csproj
```

Put this in `Program.cs` and run `dotnet run`:

```csharp
using TabKoala;

await using var browser = await TabKoalaBrowser.LaunchAsync();
var page = await browser.NewPageAsync();
await page.GotoAsync("https://example.com");
Console.WriteLine(await page.TitleAsync());
```

`LaunchAsync()` takes the options of Playwright's [`Chromium.LaunchAsync()`](https://playwright.dev/dotnet/docs/api/class-browsertype#browser-type-launch) and returns a Playwright `IBrowser`. Closing it also stops Playwright. As in Playwright, the browser is headless unless you set `Headless = false`. Unlike Playwright, new pages have the size of the browser window instead of a fixed 1280x720 viewport, unless you set `ViewportSize`, `ScreenSize`, `DeviceScaleFactor` or `IsMobile`. Needs .NET 8 or later.

`LaunchPersistentContextAsync(userDataDir, options)` keeps logins and other data in that directory. It takes the arguments of Playwright's `Chromium.LaunchPersistentContextAsync()` and returns its `IBrowserContext`, with the same viewport rule.

Errors of TabKoala are `TabKoalaException`, with a code such as `not_released` or `proxy_failed`. Errors of Playwright stay as they are.

## Cloud

The cloud is not open yet. It will run the browser on our server. You need an API key and your own proxy:

```csharp
await using var browser = await TabKoalaBrowser.LaunchAsync(new LaunchOptions
{
    Cloud = true,
    Proxy = new() { Server = "http://proxy.example.com:8080", Username = "user", Password = "password" },
});
```

`Proxy` is the only other option that works with it. The key comes from `TABKOALA_API_KEY`, or from `tabkoala login`. `tabkoala login` is a command of the npm and PyPI packages. Closing the browser ends the session.

This package is open source under the MIT license. The TabKoala browser itself is not open source.

Website: https://tabkoala.com
Contact: hello@tabkoala.com
