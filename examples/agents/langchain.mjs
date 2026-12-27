// npm install langchain @langchain/core @langchain/langgraph @langchain/mcp-adapters
// tabkoala-mcp is installed from a clone: see ../../js/tabkoala-mcp/README.md
import { MCPAdapter } from "@langchain/mcp-adapters";

const adapter = new MCPAdapter({
  servers: {
    tabkoala: { command: "npx", args: ["-y", "tabkoala-mcp"], env: { TABKOALA_BROWSER_PATH: process.env.TABKOALA_BROWSER_PATH } },
  },
});
try {
  const tools = await adapter.listTools();

  // Calling a tool needs no model and no key.
  const navigate = tools.find((tool) => tool.name.endsWith("browser_navigate"));
  const result = await navigate.invoke({ url: "https://example.com" });
  console.log(JSON.stringify(result).match(/Page Title: (.*?)\\n/)[1]);

  // A model needs a key: pass it and these tools to createAgent() of langchain. Not tested.
} finally {
  await adapter.close();
}
