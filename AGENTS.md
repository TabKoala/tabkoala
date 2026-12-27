# AGENTS.md

[CONTRIBUTING.md](CONTRIBUTING.md) has the layout, the checks, and the rules for code, text and commits. They hold for agents too.
[docs/behavior.md](docs/behavior.md) says what every language does. To use the browser instead, read `plugin/skills/tabkoala/SKILL.md`.

## Commands

```
prek run --all-files                # format and lint, opens no browser
./check.sh                          # build, install and run every package; starts headless browsers
examples/check.sh langchain         # examples by name; starts a headless browser
claude plugin validate --strict .   # after a change to the plugin, opens no browser
```

`check.sh` uses Google Chrome on macOS. Elsewhere set `TABKOALA_BROWSER_PATH`. No check needs a key for a model.

## Traps

- A change of behavior is made in all five languages and in both command line tools.
- `check.sh` compares the help text of `tabkoala`, `tabkoala serve` and `tabkoala-mcp` between JavaScript and Python.
- The version is the same in `server.json`, the plugin and the MCP packages, and `tabkoala-mcp` requires that version of `tabkoala`.
- The error texts of the cloud are copied into each language from `test/cloud-errors.json`.
- The TabKoala browser is not released and the cloud is not open: `test/cloud.mjs` uses a fake server.
