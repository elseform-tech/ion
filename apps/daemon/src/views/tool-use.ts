import { EV, type IonEvent } from "@ion/schema";
import type { Db, View } from "../store/index.js";

/**
 * When each tool was last used in a chat (Plan 22 Task 5, folded into Plan 24 Task 6: "Not used lately" after 30 days):
 * a tool call's name and what it names (a skill, a subagent), and a message that starts with a command ("/name").
 * Only ever shown; nothing is turned off by it.
 */

/** What a call names besides its tool: a skill, a subagent or a command, as agents pass it. */
const NAMED = ["skill", "subagent_type", "command", "name"];
const DETAIL_MAX = 80;

function detailOf(input: unknown): string {
  if (typeof input !== "string" || !input.trimStart().startsWith("{")) return "";
  try {
    const o = JSON.parse(input) as Record<string, unknown>;
    const v = NAMED.map((k) => o[k]).find((x) => typeof x === "string" && x.trim());
    return typeof v === "string" ? v.trim().toLowerCase().slice(0, DETAIL_MAX) : "";
  } catch {
    return "";
  }
}

/** A message's command ("/hookify:list …" → "/hookify:list"), or none. */
const commandOf = (text: unknown) =>
  typeof text === "string" ? (/^\/([\w:.-]{1,80})/.exec(text.trimStart())?.[0]?.toLowerCase() ?? "") : "";

/** An ion's own turn isn't a chat using its tools. */
const chats = (e: IonEvent) => !!e.chatId && !e.chatId.startsWith("ion:");

function used(db: Db, name: string, detail: string, at: string): void {
  db.prepare(
    `INSERT INTO view_tool_use (name, detail, at) VALUES (?, ?, ?)
     ON CONFLICT (name, detail) DO UPDATE SET at = MAX(at, excluded.at)`,
  ).run(name, detail, at);
}

export const toolUseView: View & {
  /**
   * The last time a chat used something by this name (lowercase): a tool whose name holds it (an MCP server's tools),
   * a call naming it (a skill, a subagent), or a message starting with it as a command. Null: never.
   */
  lastUsed(db: Db, name: string): string | null;
} = {
  name: "tool_use",
  version: 1,
  tables: ["view_tool_use"],
  migrate(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS view_tool_use (
      name TEXT NOT NULL, detail TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (name, detail))`);
  },
  reset(db) {
    db.exec("DELETE FROM view_tool_use");
  },
  apply(db, e) {
    if (!chats(e)) return;
    const d = e.data as { name?: unknown; input?: unknown; text?: unknown };
    if (e.type === EV.toolStarted && typeof d.name === "string")
      used(db, d.name.toLowerCase().slice(0, DETAIL_MAX), detailOf(d.input), e.ts);
    else if (e.type === EV.messageSent && commandOf(d.text)) used(db, "", commandOf(d.text), e.ts);
  },
  lastUsed(db, name) {
    const n = name.toLowerCase();
    const r = db
      .prepare(
        `SELECT MAX(at) AS at FROM view_tool_use
         WHERE detail = ? OR detail = ? OR detail LIKE ? OR (name <> '' AND instr(name, ?) > 0)`,
      )
      .get(n, `/${n}`, `/${n}:%`, n) as { at: string | null } | undefined;
    return r?.at ?? null;
  },
};
