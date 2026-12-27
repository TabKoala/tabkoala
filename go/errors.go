package tabkoala

// Error is what this package itself returns. Errors of Playwright stay Playwright's.
// Get one with errors.As.
type Error struct {
	Code    string // The name of the error, the same in every version and language.
	Message string
	Err     error // What went wrong underneath, or nil.
}

func (e *Error) Error() string { return e.Message }

// Unwrap returns Err.
func (e *Error) Unwrap() error { return e.Err }
