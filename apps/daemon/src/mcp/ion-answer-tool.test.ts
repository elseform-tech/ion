import { EV } from "@ion/schema";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expect, it, vi } from "vitest";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { needsView } from "../views/needs.js";
import { registerQuestionTool } from "./ion-answer-tool.js";

// PR #119: chief showed the wrong approval for a named question, and cards displaced broader status replies.
it.each([
  { request: "Yes, allow npm publish for the payments SDK.", shown: "payments" },
  // PR #119 review: the named chat takes precedence over another question's summary.
  { request: "Can you show me the question in the npm publish chat?", shown: "storefront" },
  { request: "Show me the question in chat npm publish.", shown: "storefront", selected: "payments" },
  { request: "What’s stuck here, and why?", shown: null },
  { request: "What's still open here?", shown: null },
])("only shows a card when appropriate for $request", async ({ request, shown, selected }) => {
  const db = openDb(":memory:");
  const store = new EventStore(db, allViews);
  const server = new McpServer({ name: "ion", version: "0" });
  const client = new Client({ name: "test", version: "0" });
  const show = vi.fn();
  const projects = ["payments", "storefront"];
  try {
    for (const [projectId, summary] of [
      ["storefront", "May I use full access?"],
      ["payments", "Allow npm publish for the payments SDK?"],
      ["private", "Allow npm publish for the payments SDK?"],
    ] as const) {
      store.append({
        type: EV.chatCreated,
        origin: "daemon",
        chatId: projectId,
        runId: null,
        data: { title: projectId === "storefront" ? "npm publish" : "publish", projectId },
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
    registerQuestionTool(server, {
      scope: { kind: "ion", ionId: "chief", projects: [...projects, "private"], turnId: "t", request },
      db,
      projects: () => projects,
      show,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const result = await client.callTool({
      name: "show_question",
      arguments: { needId: selected ?? "storefront" },
    });
    if (shown) {
      expect(result).toMatchObject({ content: [{ text: "Shown: the user's click answers it." }] });
      expect(show).toHaveBeenCalledExactlyOnceWith("chief", shown, "t");
    } else {
      expect(result).toMatchObject({ isError: true });
    }
    expect(await client.callTool({ name: "show_question", arguments: { needId: "private" } })).toMatchObject({
      isError: true,
      content: [{ text: "Not allowed" }],
    });
    expect(show).toHaveBeenCalledTimes(shown ? 1 : 0);
    expect(needsView.open(db)).toHaveLength(3);
  } finally {
    await client.close();
    await server.close();
    db.close();
  }
});
