import { EV } from "@ion/schema";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expect, it, vi } from "vitest";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { needsView } from "../views/needs.js";
import { registerQuestionTool } from "./ion-answer-tool.js";

// PR #119: chief showed a cart merge when the user explicitly named npm publish.
it("shows only the named, visible approval without answering it", async () => {
  const db = openDb(":memory:");
  const store = new EventStore(db, allViews);
  const server = new McpServer({ name: "ion", version: "0" });
  const client = new Client({ name: "test", version: "0" });
  const show = vi.fn();
  const projects = ["payments", "storefront"];
  try {
    for (const [projectId, summary] of [
      ["storefront", "Should I merge the cart drawer?"],
      ["payments", "Allow npm publish for the payments SDK?"],
      ["private", "Allow npm publish for the payments SDK?"],
    ] as const) {
      store.append({
        type: EV.chatCreated,
        origin: "daemon",
        chatId: projectId,
        runId: null,
        data: { title: projectId, projectId },
      });
      store.append({
        type: EV.needRaised,
        origin: "daemon",
        chatId: projectId,
        runId: "run",
        data: {
          needId: projectId,
          requestId: projectId,
          dedupeKey: projectId,
          kind: "ask",
          summary,
          detail: null,
          choices: [{ label: "Allow", consequence: "" }],
        },
      });
    }
    const request = "Yes, allow npm publish for the payments SDK.";
    registerQuestionTool(server, {
      scope: { kind: "ion", ionId: "chief", projects: [...projects, "private"], turnId: "t", request },
      db,
      projects: () => projects,
      show,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    expect(
      await client.callTool({ name: "show_question", arguments: { needId: "storefront" } }),
    ).toMatchObject({
      content: [{ text: "Shown: the user's click answers it." }],
    });
    expect(show).toHaveBeenCalledExactlyOnceWith("chief", "payments");
    expect(await client.callTool({ name: "show_question", arguments: { needId: "private" } })).toMatchObject({
      isError: true,
      content: [{ text: "Not allowed" }],
    });
    expect(show).toHaveBeenCalledTimes(1);
    expect(needsView.open(db)).toHaveLength(3);
  } finally {
    await client.close();
    await server.close();
    db.close();
  }
});
