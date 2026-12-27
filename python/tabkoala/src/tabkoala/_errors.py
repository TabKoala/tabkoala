"""The error of TabKoala."""


class TabKoalaError(RuntimeError):
    """What TabKoala itself raises. Errors of Playwright stay Playwright's.

    code names the error, and stays the same in every version and language.
    """

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
