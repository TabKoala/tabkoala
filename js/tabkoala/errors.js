/**
 * What TabKoala itself throws. Errors of Playwright stay Playwright's.
 * code names the error, and stays the same in every version and language.
 */
export class TabKoalaError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {ErrorOptions} [options]
   */
  constructor(code, message, options) {
    super(message, options);
    this.name = "TabKoalaError";
    this.code = code;
  }
}
