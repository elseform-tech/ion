import type { AgentUsage } from "@ion/schema";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expect, it } from "vitest";
import { registerIonUsageTool } from "./ion-tools.js";

// PR #119: chief inferred quota headroom from a model's billing and this week's spend.
it("keeps recorded spend separate from known remaining quota", async () => {
  const server = new McpServer({ name: "ion", version: "0" });
  const client = new Client({ name: "test", version: "0" });
  const row: AgentUsage = {
    harness: "opencode",
    label: "opencode",
    billing: "api",
    today: { tokens: 100, costUsd: 0.1 },
    week: { tokens: 1000, costUsd: 1.46 },
    windows: [],
    limitedUntil: null,
  };
  registerIonUsageTool(server, async () => [row]);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const call = () => client.callTool({ name: "agent_usage", arguments: {} });
    expect(await call()).toMatchObject({
      content: [{ text: expect.stringContaining("this week $1.46 · Remaining quota unknown") }],
    });
    row.windows = [{ name: "week", usedPercent: 40, resetsAt: null }];
    expect(await call()).toMatchObject({
      content: [{ text: expect.stringContaining("40% of week · this week $1.46") }],
    });
  } finally {
    await client.close();
    await server.close();
  }
});
