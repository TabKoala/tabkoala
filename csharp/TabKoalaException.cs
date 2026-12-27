namespace TabKoala;

/// <summary>What TabKoala itself throws. Errors of Playwright stay Playwright's.</summary>
public sealed class TabKoalaException : InvalidOperationException
{
    internal TabKoalaException(string code, string message, Exception? cause = null)
        : base(message, cause) => Code = code;

    /// <summary>The name of the error, for example "not_released". It stays the same in every version and language.</summary>
    public string Code { get; }
}
