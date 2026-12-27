# TabKoala plugin for Claude Code

Gives Claude Code a browser: the `tabkoala-mcp` server, and a skill that says when and how to use it.

The TabKoala browser is not released yet, so there is nothing to download. Once it is, the MCP server downloads it when it starts. The plugin also needs version 0.1.0 of the npm package `tabkoala-mcp`, which is not published yet. You can then try it with another Chromium-based browser, such as Google Chrome: set `TABKOALA_BROWSER_PATH` to its executable before you start Claude Code. It then behaves like that browser.

Needs Node.js 20 or later. Until `tabkoala-mcp` is published, install it from a clone of https://github.com/TabKoala/tabkoala in your project directory, and start Claude Code there:

```sh
npm install --install-links /path/to/tabkoala/js/tabkoala /path/to/tabkoala/js/tabkoala-mcp
claude --plugin-dir /path/to/tabkoala/plugin
```

The skill in `skills/tabkoala` uses only fields of the [Agent Skills](https://agentskills.io) standard. It has been tested in Claude Code only.

The plugin is open source under the MIT license. The TabKoala browser itself is not open source.

Website: https://tabkoala.com
Contact: hello@tabkoala.com
