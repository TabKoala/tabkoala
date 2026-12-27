# TabKoala MCP server

<!-- mcp-name: com.tabkoala/tabkoala-mcp -->

Starts the TabKoala browser and connects the official Playwright MCP server to it.

The TabKoala browser is not released yet. Once it is, the server downloads it to `~/.tabkoala/browsers` in the background when it starts, and until that is done the tools answer with the progress. Until the release there is nothing to download: try the package with another Chromium-based browser, such as Google Chrome, by setting `TABKOALA_BROWSER_PATH` to its executable. It then behaves like that browser. Without the variable, the tools answer with an error.

`tabkoala-mcp` is not published yet: on PyPI it is a placeholder (0.0.1). Install it from a clone of https://github.com/TabKoala/tabkoala and add it to Claude Code. On Windows, write `.venv/Scripts/` for `.venv/bin/`, and `python` for `python3`.

```sh
python3 -m venv .venv
.venv/bin/pip install /path/to/tabkoala/python/tabkoala /path/to/tabkoala/python/tabkoala-mcp
claude mcp add tabkoala --env TABKOALA_BROWSER_PATH=/path/to/chrome -- "$PWD/.venv/bin/tabkoala-mcp"
```

Once the package is published, this entry works without a clone:

```json
{
  "mcpServers": {
    "tabkoala": { "command": "uvx", "args": ["tabkoala-mcp"], "env": { "TABKOALA_BROWSER_PATH": "/path/to/chrome" } }
  }
}
```

The browser is headless. Add `--headed` to `args` to show its window. `--proxy-server`, `--proxy-bypass`, `--executable-path`, `--sandbox` and `--no-sandbox` apply to the browser. Options of the [Playwright MCP server](https://playwright.dev/docs/getting-started-mcp) about pages and output work too; the others, such as `--user-agent` or `--device`, stop the server with an error. Page snapshots are saved in `.playwright-mcp` in the working directory. Needs Python 3.10 or later, and no Node.js.

The browser starts when the agent first uses it. It keeps logins and other data in `~/.tabkoala/mcp`. `--user-data-dir <path>` chooses another directory, and `--isolated` starts fresh every time. One directory works with one browser at a time, so use `--isolated` for a second session at the same time.

The browser closes when your MCP client closes the connection.

## Cloud

The cloud is not open yet. With `--cloud` in `args`, the browser will run on our server instead of your computer. It starts when the agent first uses it. Set these in `env`:

- `TABKOALA_PROXY`: your own proxy, for example `http://user:password@proxy.example.com:8080`. Percent-encode special characters in the user name and password. With `--cloud` the server does not accept a proxy in `args`, because other programs and the agent could read it there.
- `TABKOALA_API_KEY`: your API key. Without it, the key saved by `tabkoala login` is used.

This package is open source under the MIT license. The TabKoala browser itself is not open source.

Website: https://tabkoala.com
Contact: hello@tabkoala.com
