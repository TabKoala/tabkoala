// npm install ai @ai-sdk/mcp
// tabkoala-mcp is installed from a clone: see ../../js/tabkoala-mcp/README.md
import { createMCPClient } from "@ai-sdk/mcp";
import { StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";

const client = await createMCPClient({
  transport: new StdioMCPTransport({
    command: "npx",
    args: ["-y", "tabkoala-mcp"],
    env: { TABKOALA_BROWSER_PATH: process.env.TABKOALA_BROWSER_PATH },
  }),
});
try {
  const tools = await client.tools();

  // Calling a tool needs no model and no key.
  const result = await tools.browser_navigate.execute({ url: "https://example.com" }, { toolCallId: "1", messages: [] });
  console.log(result.content[0].text.match(/Page Title: (.*)/)[1]);

  // A model needs a key: pass it and these tools to generateText() of ai. Not tested.
} finally {
  await client.close();
}
