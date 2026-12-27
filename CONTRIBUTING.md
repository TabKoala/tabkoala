# Contributing

## Layout

| Directory | What it is |
|---|---|
| `js/tabkoala`, `js/tabkoala-mcp` | npm packages |
| `python/tabkoala`, `python/tabkoala-mcp` | PyPI packages |
| `csharp`, `java`, `go` | NuGet package, Maven package, Go module |
| `plugin` | Claude Code plugin with a skill and the MCP server |
| `examples` | Ruby, PHP and Rust programs, and agent frameworks |
| `test`, `check.sh`, `scripts` | checks |
| `docs/behavior.md` | what every language and both command line tools do |
| `server.json` | entry for the MCP Registry, not submitted |

## Checks

```
prek run --all-files   # format and lint, with prek 0.6.2
./check.sh             # build, install and run every package
```

`prek install` runs the first before each commit. `check.sh` needs Node.js, uv, .NET SDK 8 or later, JDK 9 or later and Go. It runs the packages with Google Chrome, or with the browser in `TABKOALA_BROWSER_PATH`. The lint hooks need JDK 21 or later.

A change of behavior follows [docs/behavior.md](docs/behavior.md).

## Code

- Read the code around your change first, and write like it.
- Make the smallest change that fixes the cause. No option, layer or helper that nothing needs yet.
- A short function with one caller belongs in its caller.
- Check input where it comes in: from users, files and the network. Do not check again what the code has already made sure of.
- Let an error reach whoever can act on it. Never catch one only to log it, or to go on as if nothing happened.
- A comment gives a reason, a limit, or a trap in someone else's software. If it says what the next line does, delete it. It says how things are now: what was before is in Git.
- A public function gets a sentence on what it gives the caller.
- A new dependency needs its reason in the commit message.
- A bug fix comes with a test that fails without it.

## Text

Plain words and short sentences. Say what something does, then what it does not do yet. A number comes with its date and a way to repeat it. An error message says what happened and what to do next.

## Commits

`area: what changed`, for example `js: start the browser on first use`. The area is a directory or a part. At most 72 characters and no period, then an empty line and why, if the change does not show it. One thing per commit, and the checks pass after each one.

You may use AI tools. You answer for every line: you can explain it, and you have run it.
