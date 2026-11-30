import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Grants } from "../mcp/index.js";
import type { PmState } from "./ion-truth-pm.js";

/**
 * Where an ion's tokens go (Plan 26 Task 2, 2026-11-29): what each of ion's tools returns on the seeded state, in
 * characters, asked of ion's own MCP server with a read-only key of that ion's (an ion's turn keeps its tools' calls,
 * never their results). With the calls a turn made, it tells which tools return far more than the answer needs.
 */
export type ToolSizes = Record<string, number>;

const text = (r: unknown) =>
  ((r as { content?: { text?: string }[] }).content ?? []).map((c) => c.text ?? "").join("").length;

/** Each read-only tool's result size for this ion (chat_history: the average over its chats). */
export async function probeTools(
  o: { grants: Grants; url: string; ionId: string; projects: string[] },
  s: PmState,
  query: string,
): Promise<ToolSizes> {
  const turnId = `probe-${o.ionId}-${Date.now()}`;
  const key = o.grants.create({ kind: "ion", ionId: o.ionId, projects: o.projects, turnId, report: true });
  const c = new Client({ name: "ion-evals", version: "0" });
  const call = async (name: string, args: Record<string, unknown>) =>
    text(await c.callTool({ name, arguments: args }).catch(() => ({ content: [] })));
  try {
    await c.connect(
      new StreamableHTTPClientTransport(new URL(o.url), {
        requestInit: { headers: { Authorization: `Bearer ${key}` } },
      }),
    );
    const chats = s.chats.filter((x) => o.projects.includes(x.projectId));
    const histories = await Promise.all(chats.map((x) => call("chat_history", { chatId: x.chatId })));
    const decisions = await Promise.all(o.projects.map((p) => call("decisions", { projectId: p })));
    return {
      projects: await call("projects", {}),
      chat_list: await call("chat_list", {}),
      open_needs: await call("open_needs", {}),
      memory_index: await call("memory_index", {}),
      search_chats: await call("search_chats", { query }),
      chat_history: Math.round(histories.reduce((n, x) => n + x, 0) / (histories.length || 1)),
      decisions: Math.round(decisions.reduce((n, x) => n + x, 0) / (decisions.length || 1)),
    };
  } finally {
    await c.close().catch(() => {});
    o.grants.revoke(turnId);
  }
}
