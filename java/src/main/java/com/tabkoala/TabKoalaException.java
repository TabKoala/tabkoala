package com.tabkoala;

/** What TabKoala itself throws. Errors of Playwright stay Playwright's. */
public final class TabKoalaException extends IllegalStateException {
  private static final long serialVersionUID = 1L;

  /** The name of the error. */
  private final String code;

  TabKoalaException(String code, String message) {
    super(message);
    this.code = code;
  }

  TabKoalaException(String code, String message, Throwable cause) {
    super(message, cause);
    this.code = code;
  }

  /**
   * The name of the error. It stays the same in every version and language.
   *
   * @return for example "not_released"
   */
  public String getCode() {
    return code;
  }
}
