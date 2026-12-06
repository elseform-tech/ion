import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expect, it, vi } from "vitest";
import { UserError } from "../api/errors.js";
import { createGrants } from "./grants.js";
import { registerStartThread } from "./ion-start-thread.js";

// PR #119: even with a verbatim quote in the brief, the model restated the threshold incorrectly.
it("forwards only the selected words of the user's project task", async () => {
  const task = "Refunds over $1000 should need three approvers. Keep the $500 two-approver rule.";
  const twoChats = "Two separate chats please: add alt text to the listing, and add a checkout spinner.";
  const request = `${task}\nApp project: review the navigation separately.\n    Keep the navigation order.\n${twoChats}`;
  const startThread = vi.fn(async () => ({ chatId: "t-shop" }));
  const c = new Client({ name: "test", version: "0" });
  const server = new McpServer({ name: "ion", version: "0" });
  registerStartThread(server, {
    scope: { kind: "ion", ionId: "chief", projects: ["shop", "app"], turnId: "t", request },
    grants: createGrants(),
    need: (projectId) => {
      if (projectId === "private") throw new UserError("Not allowed");
    },
    startThread,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await c.connect(clientTransport);
  try {
    const call = (args: Record<string, string>) => c.callTool({ name: "start_thread", arguments: args });
    for (const userTask of [
      task.replace("over", "at or over"),
      "Refunds over $1000 should need three approvers.",
      "review the navigation separately.",
      "Keep the navigation order.",
    ]) {
      expect(await call({ projectId: "shop", userTask })).toMatchObject({ isError: true });
    }
    expect(await call({ projectId: "shop", userTask: "Change the scope", brief: task })).toMatchObject({
      isError: true,
    });
    expect(await call({ projectId: "private", userTask: task })).toMatchObject({
      isError: true,
      content: [{ text: "Not allowed" }],
    });
    // PR #119: the entire two-chat request reached two workers before Ion split it.
    expect(await call({ projectId: "shop", userTask: twoChats })).toMatchObject({ isError: true });
    expect(startThread).not.toHaveBeenCalled();
    // A real provider sent both fields, then fell back to a rewritten brief after rejection.
    expect(
      await call({ projectId: "shop", userTask: task, brief: "Change the other rules too" }),
    ).toMatchObject({
      content: [{ text: "Started t-shop" }],
    });
    expect(startThread).toHaveBeenCalledWith(
      "shop",
      `${task}\n\nVerify the requested outcome and any limits in that request. Report what you checked.`,
      "t",
      {},
    );
  } finally {
    await c.close();
    await server.close();
  }
});
