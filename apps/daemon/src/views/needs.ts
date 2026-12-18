import { EV, type IonEvent, type NeedInfo } from "@ion/schema";
import type { Db, View } from "../store/index.js";

type D = Record<string, unknown>;

/** Open "Needs you" items. Applied after the chats view, so a need can carry its chat's project. */
export const needsView: View & {
  /** Open needs; a question held behind the same one waiting elsewhere (an ion thread's) only with `held`. */
  open(db: Db, chatId?: string, held?: boolean): NeedInfo[];
  /** Exact original event of an open question visible in an active chat. */
  questionId(db: Db, needId: string): string | undefined;
  /** Questions held behind this one: open, waiting on its answer. */
  heldFor(db: Db, needId: string): NeedInfo[];
  /** Questions held behind one that has closed (ion stopped before settling them): to raise. */
  orphans(db: Db): NeedInfo[];
  find(
    db: Db,
    needId: string,
  ): { open: boolean; runId: string; chatId: string; decision: string | null; kind: string } | null;
  openByKey(db: Db, chatId: string, dedupeKey: string): string | null;
  openForRun(db: Db, runId: string): string[];
} = {
  name: "needs",
  version: 4,
  tables: ["view_needs"],
  migrate(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS view_needs (
      need_id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, run_id TEXT NOT NULL, project_id TEXT,
      kind TEXT NOT NULL, summary TEXT NOT NULL, detail TEXT, dedupe_key TEXT NOT NULL, open INTEGER NOT NULL, decision TEXT, raised_at TEXT NOT NULL,
      choices TEXT, blocked INTEGER NOT NULL DEFAULT 0, note TEXT, held_for TEXT)`);
  },
  reset(db) {
    db.exec("DELETE FROM view_needs");
  },
  apply(db, e: IonEvent) {
    const d = e.data as D;
    if (e.type === EV.needRaised && e.chatId && e.runId) {
      insertNeed(db, e, d);
    } else if (e.type === EV.needResolved) {
      db.prepare("UPDATE view_needs SET open = 0, decision = ? WHERE need_id = ?").run(
        String(d.decision),
        String(d.needId),
      );
    }
  },
  find(db, needId) {
    const r = db
      .prepare(
        "SELECT open, run_id AS runId, chat_id AS chatId, decision, kind FROM view_needs WHERE need_id = ?",
      )
      .get(needId) as
      | { open: number; runId: string; chatId: string; decision: string | null; kind: string }
      | undefined;
    return r ? { ...r, open: r.open === 1 } : null;
  },
  openByKey(db, chatId, dedupeKey) {
    const r = db
      .prepare("SELECT need_id AS id FROM view_needs WHERE open = 1 AND chat_id = ? AND dedupe_key = ?")
      .get(chatId, dedupeKey) as { id: string } | undefined;
    return r?.id ?? null;
  },
  // An agent's question outlives the run that asked it (the agent ends its turn to wait for you); a question about
  // a call ion stopped doesn't: the call ended with its run.
  openForRun(db, runId) {
    return (
      db
        .prepare(
          "SELECT need_id AS id FROM view_needs WHERE open = 1 AND run_id = ? AND (kind != 'ask' OR blocked = 1)",
        )
        .all(runId) as {
        id: string;
      }[]
    ).map((r) => r.id);
  },
  open(db, chatId, held = false) {
    const where = [
      "open = 1",
      ...(chatId ? ["chat_id = ?"] : []),
      ...(held ? [] : ["held_for IS NULL"]),
    ].join(" AND ");
    return rows(db, where, chatId ? [chatId] : []);
  },
  questionId(db, needId) {
    return db
      .prepare(`SELECT e.id FROM view_needs n
      JOIN view_chats c ON c.chat_id = n.chat_id AND c.archived = 0
      JOIN events e ON e.chat_id = n.chat_id AND e.run_id = n.run_id AND e.ts = n.raised_at
      WHERE n.need_id = ? AND n.open = 1 AND n.held_for IS NULL AND n.kind = 'ask'
      AND e.type = ? AND json_extract(e.data, '$.needId') = n.need_id
      ORDER BY e.rowid LIMIT 1`)
      .pluck()
      .get(needId, EV.needRaised) as string | undefined;
  },
  heldFor(db, needId) {
    return rows(db, "open = 1 AND held_for = ?", [needId]);
  },
  orphans(db) {
    return rows(
      db,
      "open = 1 AND held_for IS NOT NULL AND held_for NOT IN (SELECT need_id FROM view_needs WHERE open = 1)",
      [],
    );
  },
};

type NeedRow = Omit<NeedInfo, "choices" | "blocked" | "via"> & {
  choices: string | null;
  blocked: number;
  note: string | null;
  dedupeKey: string;
};

function rows(db: Db, where: string, args: string[]): NeedInfo[] {
  const sql = `SELECT need_id AS needId, chat_id AS chatId, run_id AS runId, project_id AS projectId, kind, summary, detail,
               raised_at AS raisedAt, choices, blocked, note, dedupe_key AS dedupeKey FROM view_needs WHERE ${where} ORDER BY rowid`;
  return (db.prepare(sql).all(...args) as NeedRow[]).map(({ choices, blocked, note, dedupeKey, ...n }) => ({
    ...n,
    ...(dedupeKey.startsWith("sandbox:") ? { sandbox: true as const } : {}),
    ...(choices ? { choices: JSON.parse(choices) } : {}),
    ...(blocked ? { blocked: true } : {}),
    ...(blocked === 2 ? { noRemember: true as const } : {}),
    ...(note ? { via: { note } } : {}),
  }));
}

/** 1: a stopped call; 2: one whose answer can't be remembered (its input was cut); 0: not a stopped call. */
function blockedOf(d: D): number {
  if (d.blocked !== true) return 0;
  return d.noRemember === true ? 2 : 1;
}

/** A raised need's row; it carries its chat's project (the chats view is applied first). */
function insertNeed(db: Db, e: IonEvent, d: D): void {
  db.prepare(
    `INSERT OR IGNORE INTO view_needs (need_id, chat_id, run_id, project_id, kind, summary, detail, dedupe_key, open, raised_at, choices, blocked, note, held_for)
     VALUES (?, ?, ?, (SELECT project_id FROM view_chats WHERE chat_id = ?), ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
  ).run(
    String(d.needId),
    e.chatId,
    e.runId,
    e.chatId,
    String(d.kind),
    String(d.summary),
    d.detail == null ? null : String(d.detail),
    String(d.dedupeKey),
    e.ts,
    d.choices ? JSON.stringify(d.choices) : null,
    blockedOf(d),
    (d.via as { note?: string } | undefined)?.note ?? null,
    typeof d.heldFor === "string" ? d.heldFor : null,
  );
}
