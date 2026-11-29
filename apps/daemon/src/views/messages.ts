import { EV, type IonEvent } from "@ion/schema";
import type { Db, View } from "../store/index.js";

const ROLE: Partial<Record<string, Role>> = {
  [EV.messageSent]: "you",
  [EV.messageCompleted]: "agent",
};

/** Who said it: you, the agent, or a plugin's hook (its follow-up message, never yours). */
type Role = "you" | "agent" | "plugin";
export type HistoryMessage = { role: Role; text: string };
export type SearchHit = { chatId: string; role: Role; text: string; ts: string };

/** Your messages (`message.sent`) and the agent's (`message.completed`), per chat, with full-text search. */
export const messagesView: View & {
  history(db: Db, chatId: string, maxChars: number): HistoryMessage[];
  /** How many characters a chat's messages hold in all. */
  size(db: Db, chatId: string): number;
  /** A chat's last message by you or by its agent, if any. */
  last(db: Db, chatId: string, role: "you" | "agent"): string | undefined;
  /** `o.hidden`: chats left out before the limit counts (security scan of #34: a short result told they matched). */
  search(
    db: Db,
    projectId: string,
    query: string,
    o: number | { limit: number; hidden?: string[] },
  ): SearchHit[];
} = {
  name: "messages",
  // 2: ion's handoff briefs left out.
  version: 2,
  tables: ["view_messages", "messages_fts"],
  migrate(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS view_messages (
      id INTEGER PRIMARY KEY, chat_id TEXT NOT NULL, project_id TEXT, role TEXT NOT NULL, text TEXT NOT NULL, ts TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS view_messages_chat ON view_messages (chat_id, id);
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5 (text, content='view_messages', content_rowid='id');`);
  },
  reset(db) {
    db.exec("DELETE FROM view_messages; INSERT INTO messages_fts (messages_fts) VALUES ('delete-all');");
  },
  apply(db, e: IonEvent) {
    const role = (e.data as { plugin?: unknown }).plugin ? "plugin" : ROLE[e.type];
    // ion's brief handing the chat to another agent isn't one of your messages (history, search, size).
    if (!role || !e.chatId || (e.data as { handoff?: unknown }).handoff === true) return;
    const text = String((e.data as { text: unknown }).text ?? "");
    const r = db
      .prepare(
        `INSERT INTO view_messages (chat_id, project_id, role, text, ts)
         VALUES (?, (SELECT project_id FROM view_chats WHERE chat_id = ?), ?, ?, ?)`,
      )
      .run(e.chatId, e.chatId, role, text, e.ts);
    db.prepare("INSERT INTO messages_fts (rowid, text) VALUES (?, ?)").run(r.lastInsertRowid, text);
  },
  last(db, chatId, role) {
    const r = db
      .prepare("SELECT text FROM view_messages WHERE chat_id = ? AND role = ? ORDER BY id DESC LIMIT 1")
      .get(chatId, role) as { text: string } | undefined;
    return r?.text;
  },
  history(db, chatId, maxChars) {
    const rows = db
      .prepare("SELECT role, text FROM view_messages WHERE chat_id = ? ORDER BY id DESC")
      .all(chatId) as HistoryMessage[];
    const kept: HistoryMessage[] = [];
    let used = 0;
    for (const m of rows) {
      used += m.text.length;
      if (used > maxChars) break;
      kept.unshift(m);
    }
    return kept;
  },
  size(db, chatId) {
    const r = db
      .prepare("SELECT coalesce(sum(length(text)), 0) AS n FROM view_messages WHERE chat_id = ?")
      .get(chatId) as { n: number };
    return r.n;
  },
  search(db, projectId, query, o) {
    const { limit, hidden = [] } = typeof o === "number" ? { limit: o } : o;
    // Each word is quoted, so the query is plain words, never FTS syntax.
    const words = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
    if (!words.length) return [];
    const match = words.map((w) => `"${w}"`).join(" ");
    return db
      .prepare(
        `SELECT m.chat_id AS chatId, m.role, m.text, m.ts FROM messages_fts f JOIN view_messages m ON m.id = f.rowid
         WHERE messages_fts MATCH ? AND m.project_id = ?
           AND m.chat_id NOT IN (SELECT value FROM json_each(?)) ORDER BY m.id DESC LIMIT ?`,
      )
      .all(match, projectId, JSON.stringify(hidden), limit) as SearchHit[];
  },
};
