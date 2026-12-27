// The MCP Registry refuses a package whose name for the server differs from the one in server.json.
import assert from "node:assert";
import { readFileSync } from "node:fs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const server = JSON.parse(read("server.json"));
const npm = JSON.parse(read("js/tabkoala-mcp/package.json"));
const python = read("python/tabkoala-mcp/pyproject.toml").match(/^version = "(.*)"/m)[1];
const plugin = JSON.parse(read("plugin/.claude-plugin/plugin.json"));

assert.equal(npm.mcpName, server.name);
assert(read("python/tabkoala-mcp/README.md").includes(`<!-- mcp-name: ${server.name} -->`));
for (const version of [npm.version, python, plugin.version, ...server.packages.map((item) => item.version)]) {
  assert.equal(version, server.version);
}
// tabkoala-mcp uses internal modules of tabkoala, so the two go together.
assert.equal(npm.dependencies.tabkoala, server.version);
assert(read("python/tabkoala-mcp/pyproject.toml").includes(`"tabkoala==${server.version}"`));
console.log("registry names and versions ok");
