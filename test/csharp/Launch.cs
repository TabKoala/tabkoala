using System.Text.Json;
using Microsoft.Playwright;
using TabKoala;

static void Check(bool ok, string what)
{
    if (!ok) throw new Exception($"Failed: {what}");
}

static async Task Fails(string text, BrowserTypeLaunchOptions? options = null)
{
    try
    {
        await TabKoalaBrowser.LaunchAsync(options);
    }
    catch (Exception error) when (error.Message.Contains(text))
    {
        return;
    }
    throw new Exception($"LaunchAsync() must fail with: {text}");
}

// test/install.mjs runs this.
if (args is ["install"])
{
    try
    {
        Console.Error.WriteLine($"Installed: {await TabKoalaBrowser.InstallAsync()}");
    }
    catch (Exception error)
    {
        Console.Error.WriteLine(error.Message);
        Environment.Exit(1);
    }
    return;
}

// test/cloud.mjs runs this and checks the output.
if (args is ["cloud"])
{
    var read = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
    foreach (var item in JsonSerializer.Deserialize<CloudCase[]>(Environment.GetEnvironmentVariable("CLOUD_CASES")!, read)!)
    {
        Dictionary<string, string> result = [];
        try
        {
            var browser = await TabKoalaBrowser.LaunchAsync(new LaunchOptions { Cloud = true, Proxy = item.Proxy, Headless = item.Headless });
            var page = await browser.NewPageAsync();
            await page.GotoAsync("data:text/html,<title>cloud</title>");
            result["title"] = await page.TitleAsync();
            result["size"] = await page.EvaluateAsync<string>("`${innerWidth}x${innerHeight}`");
            await browser.CloseAsync();
            await browser.CloseAsync();
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            result["error"] = error.Message;
            if (error is TabKoalaException own) result["code"] = own.Code;
        }
        Console.WriteLine($"RESULT {JsonSerializer.Serialize(result)}");
    }
    return;
}

Console.WriteLine($".NET {Environment.Version}");
var one = await TabKoalaBrowser.LaunchAsync();
var two = await TabKoalaBrowser.LaunchAsync(new() { Args = ["--lang=en"] });
foreach (var browser in new[] { one, two })
{
    var page = await browser.NewPageAsync();
    await page.GotoAsync("https://example.com");
    Check(await page.TitleAsync() == "Example Domain", "title");
    // No fixed viewport, unless the caller asks for one.
    Check(page.ViewportSize is null, "viewport of NewPageAsync()");
    var context = await browser.NewContextAsync(new() { Locale = "en-US" });
    var other = await context.NewPageAsync();
    Check(other.ViewportSize is null, "viewport of NewContextAsync()");
    Check(await other.EvaluateAsync<string>("navigator.language") == "en-US", "locale");
    var small = await browser.NewPageAsync(new() { ViewportSize = new() { Width = 400, Height = 300 } });
    Check(small.ViewportSize is { Width: 400, Height: 300 }, "own viewport");
    var sharp = await browser.NewPageAsync(new() { DeviceScaleFactor = 3 });
    Check(await sharp.EvaluateAsync<int>("devicePixelRatio") == 3, "device scale factor");
    await browser.NewPageAsync(new() { ViewportSize = ViewportSize.NoViewport });
    await browser.NewPageAsync(new() { ScreenSize = new() { Width = 1920, Height = 1080 } });
    await browser.CloseAsync();
    await browser.CloseAsync();
    Check(!browser.IsConnected, "closed");
}
await using (var browser = await TabKoalaBrowser.LaunchAsync())
{
    var disconnected = 0;
    browser.Disconnected += (_, _) => disconnected++;
    await browser.CloseAsync();
    Check(disconnected == 1, "Disconnected event");
}
var data = Directory.CreateTempSubdirectory("tabkoala-data-").FullName;
foreach (var saved in new[] { null, "kept" })
{
    var context = await TabKoalaBrowser.LaunchPersistentContextAsync(data);
    var page = await context.NewPageAsync();
    await page.GotoAsync("https://example.com");
    Check(page.ViewportSize is null, "viewport of the persistent context");
    Check(await page.EvaluateAsync<string?>("localStorage.getItem('check')") == saved, "saved data");
    await page.EvaluateAsync("localStorage.setItem('check', 'kept')");
    await context.CloseAsync();
    await context.CloseAsync();
}
await using (var sized = await TabKoalaBrowser.LaunchPersistentContextAsync(data, new() { ViewportSize = new() { Width = 400, Height = 300 } }))
{
    Check((await sized.NewPageAsync()).ViewportSize is { Width: 400, Height: 300 }, "own viewport of the persistent context");
}
await Fails("executable doesn't exist", new() { ExecutablePath = "/nope" });
Environment.SetEnvironmentVariable("TABKOALA_BROWSER_PATH", null);
await Fails("not released yet");

internal record CloudCase(Proxy? Proxy, bool? Headless);
