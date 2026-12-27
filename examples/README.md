# Examples

In the `examples` directory, run them with `./check.sh` and their names, for example `./check.sh ruby langchain`. This needs Node.js and a browser in `TABKOALA_BROWSER_PATH`.

## Other languages

There is no TabKoala package for these languages. Start the browser with the npm or PyPI package, then connect to it with a CDP library. The packages are not published yet, so install one from a clone:

```sh
npm install --install-links /path/to/tabkoala/js/tabkoala
```

```
npx tabkoala serve
```

- `ruby`: [Ferrum](https://github.com/rubycdp/ferrum), needs Ruby 3.3 or later
- `php`: [chrome-php/chrome](https://github.com/chrome-php/chrome)
- `rust`: [chromiumoxide](https://github.com/mattsse/chromiumoxide)

Each example opens a page in the running browser, prints its title and disconnects.

## Agent frameworks

One short file each in `agents`. They run without a model and without a key, and only show that the framework reaches the browser. Adding a model needs a key and is not tested. `tabkoala-mcp` 0.1.0 is not on npm yet: [its README](../js/tabkoala-mcp/README.md) installs it from a clone, and `check.sh` uses the one in this repository.

| Name               | Connects through        | Tested with                                         |
| ------------------ | ----------------------- | --------------------------------------------------- |
| `claude-agent-sdk` | `tabkoala-mcp`          | 0.3.358                                             |
| `vercel-ai-sdk`    | `tabkoala-mcp`          | `ai` 7.1.20, `@ai-sdk/mcp` 2.0.122                  |
| `langchain`        | `tabkoala-mcp`          | `langchain` 1.6.14, `@langchain/mcp-adapters` 2.0.3 |
| `stagehand`        | the path of the browser | 4.5.0                                               |
| `browser-use`      | `tabkoala serve`        | 1.0.12                                              |

Stagehand 4 cannot connect to `tabkoala serve`: `localBrowser.connect()` waits and does not return. So Stagehand starts the browser itself, with its own arguments, and the TabKoala packages are not used. Vercel AI SDK needs Node.js 22, Stagehand 22.18. browser-use needs uv for `check.sh`.
