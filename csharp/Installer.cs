using System.ComponentModel;
using System.Diagnostics;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace TabKoala;

// Downloads the browser and remembers where it is. All TabKoala packages and apps share ~/.tabkoala/browsers.
internal static class Installer
{
    private const string NotReleased = "The TabKoala browser is not released yet. "
        + "To test with another Chromium-based browser, set TABKOALA_BROWSER_PATH to its executable.";
    private const string Failed = "Could not download the TabKoala browser. Try again, or set TABKOALA_BROWSER_PATH to a browser.";
    private const string BadList = "The list of TabKoala browsers is not valid.";
    private static readonly TimeSpan Idle = TimeSpan.FromSeconds(60); // A download fails after this long without data.

    internal static readonly string Agent = $"tabkoala-csharp/{typeof(Installer).Assembly.GetName().Version!.ToString(3)}";

    // The variable first: containers and CI change it.
    internal static string Home
    {
        get
        {
            var home = Environment.GetEnvironmentVariable(OperatingSystem.IsWindows() ? "USERPROFILE" : "HOME");
            return string.IsNullOrEmpty(home) ? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) : home;
        }
    }

    private static string Folder => Path.Combine(Home, ".tabkoala", "browsers");

    internal static async Task<string> FindAsync(string? given)
    {
        if (!string.IsNullOrEmpty(given)) return given;
        var path = Environment.GetEnvironmentVariable("TABKOALA_BROWSER_PATH");
        if (!string.IsNullOrEmpty(path)) return path;
        return Installed(Folder)?.File ?? await InstallAsync().ConfigureAwait(false);
    }

    internal static async Task<string> InstallAsync()
    {
        var address = Environment.GetEnvironmentVariable("TABKOALA_DOWNLOAD_URL");
        if (string.IsNullOrEmpty(address)) address = "https://tabkoala.com/browser.json";
        var entry = Read(await ListAsync(address).ConfigureAwait(false), Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Host == "127.0.0.1");
        var home = Folder;
        Directory.CreateDirectory(home);
        Clean(home);
        var old = Installed(home);
        if (old?.Version == entry.Version) return old.Value.File;

        // A new directory every time: nothing has to be renamed, and nothing of another program is in the way.
        var name = $"{entry.Version}-{Path.GetRandomFileName().Replace(".", "")}";
        var directory = Path.Combine(home, name);
        var executable = Path.Combine(directory, entry.Executable);
        Directory.CreateDirectory(directory);
        try
        {
            Console.Error.WriteLine($"Downloading TabKoala {entry.Version}...");
            var archive = Path.Combine(directory, "download.tar.gz");
            await DownloadAsync(entry, archive).ConfigureAwait(false);
            await UnpackAsync(archive, directory).ConfigureAwait(false);
            File.Delete(archive);
            if (!File.Exists(executable)) throw new TabKoalaException("invalid_browser_list", BadList);
            // Only this makes the new browser the one that starts.
            var current = Path.Combine(home, $"current-{name}.tmp");
            File.WriteAllText(current, JsonSerializer.Serialize(new { version = entry.Version, executable = $"{name}/{entry.Executable}" }));
            await ReplaceAsync(current, Path.Combine(home, "current.json")).ConfigureAwait(false);
        }
        catch
        {
            Delete(directory);
            throw;
        }
        return executable;
    }

    // One client each for the whole program. Without redirects, for requests that must reach only the server
    // they are sent to: the list of browsers, and the cloud with its key.
    internal static readonly HttpClient Direct = Client(follow: false);
    private static readonly HttpClient Following = Client(follow: true);

    private static HttpClient Client(bool follow)
    {
        var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = follow }) { Timeout = Timeout.InfiniteTimeSpan };
        client.DefaultRequestHeaders.UserAgent.ParseAdd(Agent);
        return client;
    }

    // HttpClient reports an address without a scheme, or with another one, with exceptions of its own.
    internal static bool IsHttp(string address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);

    private static async Task<string> ListAsync(string address)
    {
        if (!IsHttp(address)) throw new TabKoalaException("download_failed", Failed);
        try
        {
            using var limit = new CancellationTokenSource(Idle);
            using var response = await Direct.GetAsync(address, limit.Token).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.NotFound) throw new TabKoalaException("not_released", NotReleased);
            if (response.StatusCode != HttpStatusCode.OK) throw new TabKoalaException("download_failed", Failed);
            return await response.Content.ReadAsStringAsync(limit.Token).ConfigureAwait(false);
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or IOException or UriFormatException or NotSupportedException)
        {
            throw new TabKoalaException("download_failed", Failed, error);
        }
    }

    private record struct Entry(string Version, string Url, string Sha256, string Executable, long Size);

    // The list is not trusted: everything that is used from it is checked here. Only a list on this computer may use http.
    private static Entry Read(string text, bool local)
    {
        static string Text(JsonElement item, string name) =>
            item.ValueKind == JsonValueKind.Object && item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString()! : "";

        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(text);
        }
        catch (JsonException)
        {
            throw new TabKoalaException("download_failed", Failed);
        }
        using (document)
        {
            var list = document.RootElement;
            var version = Text(list, "version");
            if (!Regex.IsMatch(version, @"\A[0-9]+(\.[0-9]+)*\z") || !list.TryGetProperty("files", out var files) || files.ValueKind != JsonValueKind.Object)
            {
                throw new TabKoalaException("invalid_browser_list", BadList);
            }
            var system = System();
            if (!files.TryGetProperty(system, out var file)) throw new TabKoalaException("unsupported_system", $"There is no TabKoala browser for {system} yet.");
            var (url, sha256, executable) = (Text(file, "url"), Text(file, "sha256"), Text(file, "executable"));
            var secure = url.StartsWith("https://", StringComparison.Ordinal) || (local && url.StartsWith("http://", StringComparison.Ordinal));
            if (!Regex.IsMatch(executable, @"\A[A-Za-z0-9_ ./-]+\z") || executable.StartsWith('/') || executable.Contains("..")
                || !secure || !Regex.IsMatch(sha256, @"\A[0-9a-f]{64}\z"))
            {
                throw new TabKoalaException("invalid_browser_list", BadList);
            }
            var size = file.TryGetProperty("size", out var number) && number.ValueKind == JsonValueKind.Number && number.TryGetInt64(out var bytes) ? bytes : 0;
            return new(version, url, sha256, executable, size);
        }
    }

    // The same names as process.platform and process.arch of Node.js, for this program.
    private static string System()
    {
        var platform = OperatingSystem.IsWindows() ? "win32" : OperatingSystem.IsMacOS() ? "darwin" : "linux";
        return $"{platform}-{RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant()}";
    }

    private static async Task DownloadAsync(Entry entry, string file)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        try
        {
            using var limit = new CancellationTokenSource(Idle);
            using var request = new HttpRequestMessage(HttpMethod.Get, entry.Url);
            request.Headers.AcceptEncoding.ParseAdd("identity"); // The checksum is of the bytes of the file.
            using var response = await Following.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, limit.Token).ConfigureAwait(false);
            if (response.StatusCode != HttpStatusCode.OK) throw new TabKoalaException("download_failed", Failed);
            using var input = await response.Content.ReadAsStreamAsync(limit.Token).ConfigureAwait(false);
            using var output = File.Create(file);
            var buffer = new byte[1 << 16];
            long got = 0, shown = 0;
            while (true)
            {
                limit.CancelAfter(Idle);
                var count = await input.ReadAsync(buffer, limit.Token).ConfigureAwait(false);
                if (count == 0) break;
                hash.AppendData(buffer, 0, count);
                await output.WriteAsync(buffer.AsMemory(0, count), limit.Token).ConfigureAwait(false);
                got += count;
                var percent = entry.Size > 0 ? Math.Min(100, got * 10 / entry.Size * 10) : 0;
                if (percent > shown) Console.Error.Write($"{shown = percent}% ");
            }
            if (shown > 0) Console.Error.WriteLine();
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or IOException or UriFormatException or NotSupportedException)
        {
            throw new TabKoalaException("download_failed", Failed, error);
        }
        if (!string.Equals(Convert.ToHexString(hash.GetHashAndReset()), entry.Sha256, StringComparison.OrdinalIgnoreCase))
        {
            throw new TabKoalaException("damaged_download", "The downloaded TabKoala browser is damaged: its checksum is wrong.");
        }
    }

    private static async Task UnpackAsync(string archive, string directory)
    {
        // Git Bash has its own tar, which does not take paths with a drive letter.
        var tar = OperatingSystem.IsWindows() ? Path.Combine(Environment.SystemDirectory, "tar.exe") : "tar";
        var start = new ProcessStartInfo(tar, ["-xf", archive, "-C", directory]) { RedirectStandardOutput = true };
        try
        {
            using var process = Process.Start(start)!;
            // Nothing may go to the standard output of this program.
            await process.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardError()).ConfigureAwait(false);
            await process.WaitForExitAsync().ConfigureAwait(false);
            if (process.ExitCode != 0) throw new TabKoalaException("download_failed", Failed, new IOException($"tar exited with {process.ExitCode}"));
        }
        catch (Exception error) when (error is Win32Exception or IOException)
        {
            throw new TabKoalaException("download_failed", Failed, error);
        }
    }

    private static (string Version, string File)? Installed(string home)
    {
        try
        {
            using var current = JsonDocument.Parse(File.ReadAllText(Path.Combine(home, "current.json")));
            var file = Path.Combine(home, current.RootElement.GetProperty("executable").GetString()!);
            if (File.Exists(file)) return (current.RootElement.GetProperty("version").GetString()!, file);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or KeyNotFoundException or InvalidOperationException or ArgumentException)
        {
            // Nothing is installed.
        }
        return null;
    }

    // A program that was ended by force leaves its directory behind, with the unfinished download in it.
    private static void Clean(string home)
    {
        foreach (var directory in Directory.GetDirectories(home))
        {
            // One look at the file: another program can take it away at any time, and then it has no valid time.
            var archive = new FileInfo(Path.Combine(directory, "download.tar.gz"));
            if (archive.Exists && DateTime.UtcNow - archive.LastWriteTimeUtc >= TimeSpan.FromHours(1)) Delete(directory);
        }
    }

    private static void Delete(string directory)
    {
        try
        {
            Directory.Delete(directory, true);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            // It is removed by a later install, or stays unused.
        }
    }

    // An antivirus program on Windows can hold a file open for a moment, so a rename is tried again.
    private static async Task ReplaceAsync(string source, string target)
    {
        for (var tries = 0; ; tries++)
        {
            try
            {
                File.Move(source, target, true);
                return;
            }
            catch (Exception error) when (tries < 20 && error is IOException or UnauthorizedAccessException)
            {
                await Task.Delay(100).ConfigureAwait(false);
            }
        }
    }
}
