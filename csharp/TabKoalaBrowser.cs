using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using Microsoft.Playwright;

namespace TabKoala;

/// <summary>The options of Playwright's Chromium.LaunchAsync(), and Cloud.</summary>
public class LaunchOptions : BrowserTypeLaunchOptions
{
    /// <summary>
    /// Run the browser in the cloud, through the proxy in Proxy. No other option works with it.
    /// The cloud is not open yet.
    /// </summary>
    public bool Cloud { get; set; }
}

/// <summary>Starts the TabKoala browser.</summary>
public static class TabKoalaBrowser
{
    /// <summary>
    /// Start the browser. Takes the options of Playwright's Chromium.LaunchAsync(), or LaunchOptions, and returns Playwright's IBrowser.
    /// </summary>
    public static async Task<IBrowser> LaunchAsync(BrowserTypeLaunchOptions? options = null)
    {
        if (options is LaunchOptions { Cloud: true }) return await LaunchCloudAsync(options).ConfigureAwait(false);
        var path = await Installer.FindAsync(options?.ExecutablePath).ConfigureAwait(false);

        var playwright = await Playwright.CreateAsync().ConfigureAwait(false);
        try
        {
            var browser = await playwright.Chromium.LaunchAsync(new(options!) { ExecutablePath = path }).ConfigureAwait(false);
            return BrowserProxy.Wrap(browser, playwright, () => Task.CompletedTask);
        }
        catch
        {
            playwright.Dispose();
            throw;
        }
    }

    /// <summary>
    /// Takes the arguments of Playwright's Chromium.LaunchPersistentContextAsync() and returns Playwright's IBrowserContext.
    /// </summary>
    public static async Task<IBrowserContext> LaunchPersistentContextAsync(string userDataDir, BrowserTypeLaunchPersistentContextOptions? options = null)
    {
        var used = options is null ? new BrowserTypeLaunchPersistentContextOptions() : new BrowserTypeLaunchPersistentContextOptions(options);
        used.ViewportSize = BrowserProxy.Viewport(used.ViewportSize, used.ScreenSize, used.DeviceScaleFactor, used.IsMobile);
        used.ExecutablePath = await Installer.FindAsync(used.ExecutablePath).ConfigureAwait(false);

        var playwright = await Playwright.CreateAsync().ConfigureAwait(false);
        try
        {
            var context = await playwright.Chromium.LaunchPersistentContextAsync(userDataDir, used).ConfigureAwait(false);
            return ContextProxy.Wrap(context, playwright);
        }
        catch
        {
            playwright.Dispose();
            throw;
        }
    }

    /// <summary>Download the newest browser, unless it is there already, and return the path of its executable.</summary>
    public static Task<string> InstallAsync() => Installer.InstallAsync();

    private static async Task<IBrowser> LaunchCloudAsync(BrowserTypeLaunchOptions options)
    {
        var start = Cloud.Prepare(options);
        // The driver first: it takes a while to start, and a session counts from the moment it exists.
        var playwright = await Playwright.CreateAsync().ConfigureAwait(false);
        Func<Task>? end = null;
        try
        {
            (var connectUrl, end) = await start().ConfigureAwait(false);
            return BrowserProxy.Wrap(await playwright.Chromium.ConnectOverCDPAsync(connectUrl).ConfigureAwait(false), playwright, end);
        }
        catch (Exception error)
        {
            // The session first: it counts until it has ended.
            if (end is not null) await end().ConfigureAwait(false);
            playwright.Dispose();
            if (end is null || error is not (PlaywrightException or TimeoutException)) throw;
        }
        // Not inside the catch block, and without the error: it can contain the address, which lets anyone use the session.
        throw new TabKoalaException("connect_failed", "Could not connect to the cloud browser.");
    }
}

// Passes everything to Playwright's browser, also what later Playwright versions add to IBrowser.
[SuppressMessage("Performance", "CA1852", Justification = "DispatchProxy derives from it at run time.")]
internal class BrowserProxy : DispatchProxy
{
    private IBrowser _browser = null!;
    private IPlaywright _playwright = null!;
    private Lazy<Task> _end = null!;

    internal static IBrowser Wrap(IBrowser browser, IPlaywright playwright, Func<Task> end)
    {
        var proxy = Create<IBrowser, BrowserProxy>();
        ((BrowserProxy)(object)proxy)._browser = browser;
        ((BrowserProxy)(object)proxy)._playwright = playwright;
        ((BrowserProxy)(object)proxy)._end = new(end);
        return proxy;
    }

    protected override object? Invoke(MethodInfo? method, object?[]? args) => method!.Name switch
    {
        nameof(IBrowser.NewContextAsync) => _browser.NewContextAsync(OwnViewport((BrowserNewContextOptions?)args![0])),
        nameof(IBrowser.NewPageAsync) => _browser.NewPageAsync(OwnViewport((BrowserNewPageOptions?)args![0])),
        nameof(IBrowser.CloseAsync) => CloseAsync((BrowserCloseOptions?)args![0]),
        nameof(IAsyncDisposable.DisposeAsync) => new ValueTask(CloseAsync(null)),
        _ => method.Invoke(_browser, BindingFlags.DoNotWrapExceptions, null, args, null),
    };

    private async Task CloseAsync(BrowserCloseOptions? options)
    {
        try
        {
            await _browser.CloseAsync(options).ConfigureAwait(false);
        }
        finally
        {
            await _end.Value.ConfigureAwait(false);
            _playwright.Dispose();
        }
    }

    // Playwright's own default is a fixed 1280x720 viewport, which does not match the window or the screen.
    internal static ViewportSize? Viewport(ViewportSize? given, params object?[] others) =>
        given is null && others.All(other => other is null) ? ViewportSize.NoViewport : given;

    private static BrowserNewContextOptions OwnViewport(BrowserNewContextOptions? options)
    {
        var used = options is null ? new BrowserNewContextOptions() : new BrowserNewContextOptions(options);
        used.ViewportSize = Viewport(used.ViewportSize, used.ScreenSize, used.DeviceScaleFactor, used.IsMobile);
        return used;
    }

    private static BrowserNewPageOptions OwnViewport(BrowserNewPageOptions? options)
    {
        var used = options is null ? new BrowserNewPageOptions() : new BrowserNewPageOptions(options);
        used.ViewportSize = Viewport(used.ViewportSize, used.ScreenSize, used.DeviceScaleFactor, used.IsMobile);
        return used;
    }
}

// Stops Playwright when the context is closed.
[SuppressMessage("Performance", "CA1852", Justification = "DispatchProxy derives from it at run time.")]
internal class ContextProxy : DispatchProxy
{
    private IBrowserContext _context = null!;
    private IPlaywright _playwright = null!;

    internal static IBrowserContext Wrap(IBrowserContext context, IPlaywright playwright)
    {
        var proxy = Create<IBrowserContext, ContextProxy>();
        ((ContextProxy)(object)proxy)._context = context;
        ((ContextProxy)(object)proxy)._playwright = playwright;
        return proxy;
    }

    protected override object? Invoke(MethodInfo? method, object?[]? args) => method!.Name switch
    {
        nameof(IBrowserContext.CloseAsync) => CloseAsync((BrowserContextCloseOptions?)args![0]),
        nameof(IAsyncDisposable.DisposeAsync) => new ValueTask(CloseAsync(null)),
        _ => method.Invoke(_context, BindingFlags.DoNotWrapExceptions, null, args, null),
    };

    private async Task CloseAsync(BrowserContextCloseOptions? options)
    {
        try
        {
            await _context.CloseAsync(options).ConfigureAwait(false);
        }
        finally
        {
            _playwright.Dispose();
        }
    }
}
