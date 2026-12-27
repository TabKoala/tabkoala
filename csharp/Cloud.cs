using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Playwright;

namespace TabKoala;

internal static class Cloud
{
    // The same texts in every language. test/cloud-errors.json has them too.
    private static readonly Dictionary<string, string> Errors = new()
    {
        ["invalid_key"] = "The API key is not valid. Run \"tabkoala login\" again, or check TABKOALA_API_KEY.",
        ["account_blocked"] = "This account is blocked. Write to support@tabkoala.com.",
        ["cloud_not_enabled"] = "This account does not have access to the cloud yet.",
        ["proxy_required"] = "The cloud needs your own proxy. Set the proxy option.",
        ["invalid_proxy"] = "The proxy address is not valid. Use http, https, socks5 or socks5h, with a host and a port.",
        ["proxy_failed"] = "The proxy does not work. Check its address, user name and password.",
        ["concurrency_limit"] = "This account cannot run more cloud browsers at the same time. Close one first.",
        ["too_many_requests"] = "This account started too many cloud browsers. Try again later.",
        ["monthly_limit"] = "This account has used its cloud time for this month. It resets on the 1st (UTC).",
        ["cloud_busy"] = "All cloud browsers are in use. Try again in a few minutes.",
        ["cloud_disabled"] = "The cloud is not open at the moment.",
    };

    // Checks the launch options for the cloud, and returns what starts a session with them.
    internal static Func<Task<(string ConnectUrl, Func<Task> End)>> Prepare(BrowserTypeLaunchOptions options)
    {
        var names = typeof(BrowserTypeLaunchOptions).GetProperties()
            .Where(property => property.Name != nameof(options.Proxy) && property.GetValue(options) is not null)
            .Select(property => property.Name).ToList();
        if (names.Count > 0) throw new TabKoalaException("unsupported_option", $"The cloud option works only with the proxy option. Remove: {string.Join(", ", names)}");
        var proxy = ProxyAddress(options.Proxy);
        var key = ReadKey();
        return () => StartAsync(key, proxy);
    }

    private static async Task<(string ConnectUrl, Func<Task> End)> StartAsync(string key, string proxy)
    {
        // The server waits up to 90 seconds for the browser.
        var (status, reply) = await RequestAsync(key, HttpMethod.Post, "/v1/sessions", new { proxy }, 100).ConfigureAwait(false);
        var (id, connectUrl) = (reply.GetValueOrDefault("id"), reply.GetValueOrDefault("connectUrl"));
        if (status != HttpStatusCode.Created || string.IsNullOrEmpty(id) || string.IsNullOrEmpty(connectUrl))
        {
            var code = reply.GetValueOrDefault("error", "");
            if (Errors.TryGetValue(code, out var message)) throw new TabKoalaException(code, message);
            throw new TabKoalaException("unexpected_reply", $"The TabKoala server sent an unexpected reply (status {(int)status}).");
        }

        return (connectUrl, async () =>
        {
            // The session also ends without this, when the connection closes. This waits until the server knows it.
            // A status of 404 means that it has ended already.
            var ended = false;
            try
            {
                var deleted = (await RequestAsync(key, HttpMethod.Delete, $"/v1/sessions/{id}", null, 30).ConfigureAwait(false)).Status;
                ended = (int)deleted is >= 200 and < 300 || deleted == HttpStatusCode.NotFound;
            }
            catch (TabKoalaException)
            {
                // The session has not ended, and ended stays false.
            }
            if (!ended) await Console.Error.WriteLineAsync("Could not end the cloud session. It ends when its connection closes.").ConfigureAwait(false);
        }
        );
    }

    private static string ProxyAddress(Proxy? proxy)
    {
        if (string.IsNullOrEmpty(proxy?.Server)) throw new TabKoalaException("proxy_required", Errors["proxy_required"]);
        if (!string.IsNullOrEmpty(proxy.Bypass)) throw new TabKoalaException("unsupported_option", "The cloud cannot bypass the proxy. Remove the bypass option.");
        var address = proxy.Server.Contains("://") ? proxy.Server : $"http://{proxy.Server}";
        if (string.IsNullOrEmpty(proxy.Username) && string.IsNullOrEmpty(proxy.Password)) return address;
        if (address.Contains('@'))
        {
            throw new TabKoalaException("unsupported_option", "The proxy address already has a user name. Remove it, or the username and password options.");
        }
        var start = address.IndexOf("://", StringComparison.Ordinal) + 3;
        return address.Insert(start, $"{Uri.EscapeDataString(proxy.Username ?? "")}:{Uri.EscapeDataString(proxy.Password ?? "")}@");
    }

    private static string ReadKey()
    {
        var key = Environment.GetEnvironmentVariable("TABKOALA_API_KEY");
        if (string.IsNullOrEmpty(key))
        {
            try
            {
                key = File.ReadAllText(Path.Combine(Installer.Home, ".tabkoala", "key"));
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                throw new TabKoalaException("no_api_key", "The cloud needs an API key. Run \"tabkoala login\", or set TABKOALA_API_KEY.");
            }
        }
        key = key.Trim();
        // An HTTP library could repeat a key with a wrong character in its error message.
        if (!Regex.IsMatch(key, @"\Atk_[0-9a-f]{48}\z")) throw new TabKoalaException("invalid_key", Errors["invalid_key"]);
        return key;
    }

    private static async Task<(HttpStatusCode Status, Dictionary<string, string> Reply)> RequestAsync(string key, HttpMethod method, string route, object? body, int seconds)
    {
        var api = Environment.GetEnvironmentVariable("TABKOALA_API_URL");
        var address = (string.IsNullOrEmpty(api) ? "https://api.tabkoala.com" : api) + route;
        if (!Installer.IsHttp(address)) throw new TabKoalaException("unreachable", "Could not reach the TabKoala server.");
        using var request = new HttpRequestMessage(method, address);
        request.Headers.Authorization = new("Bearer", key);
        if (body is not null) request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(seconds));
        HttpStatusCode status;
        string text;
        try
        {
            using var response = await Installer.Direct.SendAsync(request, limit.Token).ConfigureAwait(false);
            status = response.StatusCode;
            text = await response.Content.ReadAsStringAsync(limit.Token).ConfigureAwait(false);
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or IOException)
        {
            throw new TabKoalaException("unreachable", "Could not reach the TabKoala server.");
        }
        try
        {
            using var reply = JsonDocument.Parse(text);
            return (status, reply.RootElement.EnumerateObject().Where(item => item.Value.ValueKind == JsonValueKind.String)
                .ToDictionary(item => item.Name, item => item.Value.GetString()!));
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or ArgumentException)
        {
            return (status, []); // Without a readable reply, the status says enough.
        }
    }
}
