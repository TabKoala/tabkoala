// npm install @anthropic-ai/claude-agent-sdk
// tabkoala-mcp is installed from a clone: see ../../js/tabkoala-mcp/README.md
import { query } from "@anthropic-ai/claude-agent-sdk";

const options = {
  mcpServers: {
    tabkoala: { command: "npx", args: ["-y", "tabkoala-mcp"], env: { TABKOALA_BROWSER_PATH: process.env.TABKOALA_BROWSER_PATH } },
  },
  allowedTools: ["mcp__tabkoala__*"],
  settingSources: [], // Do not load the settings of Claude Code on this computer.
  strictMcpConfig: true,
};

// An empty conversation connects the server without a key.
const done = new AbortController();
async function* nothing() {
  await new Promise((resolve) => done.signal.addEventListener("abort", resolve));
}
const session = query({ prompt: nothing(), options });
let server;
do {
  await new Promise((resolve) => setTimeout(resolve, 200));
  [server] = await session.mcpServerStatus();
} while (server.status === "pending");
console.log(`${server.name} ${server.status}`);
done.abort();
session.close();

// A task for Claude needs ANTHROPIC_API_KEY: pass a prompt and these options to query(). Not tested.
