import { EV, type IonEvent } from "@ion/schema";
import type { Db, View } from "../store/index.js";

type Ran = { projectId: string; routineId: string; name: string; due: string | null; chatId?: string };
export type RoutineCursor = { when: string; afterId: string | null; attemptedAt: string | null };

/** Each time a routine ran (or its slot was skipped): the last slot each one had, and the threads routines started. */
export const routinesView: View & {
  /** The last slot (ISO) the schedule handled for this routine; null: none yet. */
  lastDue(db: Db, projectId: string, routineId: string): string | null;
  /** The name of the routine that started each thread. */
  threads(db: Db): Map<string, string>;
  cursor(db: Db, projectId: string, routineId: string): RoutineCursor | null;
} = {
  name: "routines",
  version: 2,
  tables: ["view_routine_runs", "view_routine_cursors"],
  migrate(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS view_routine_runs (
      project_id TEXT NOT NULL, routine_id TEXT NOT NULL, name TEXT NOT NULL, due TEXT, chat_id TEXT);
      CREATE TABLE IF NOT EXISTS view_routine_cursors (
        project_id TEXT NOT NULL, routine_id TEXT NOT NULL, schedule TEXT NOT NULL, after_id TEXT,
        attempted_at TEXT, PRIMARY KEY (project_id, routine_id))`);
  },
  reset(db) {
    db.exec("DELETE FROM view_routine_runs; DELETE FROM view_routine_cursors");
  },
  apply(db, e: IonEvent) {
    if (e.type === EV.routineCursor) return saveCursor(db, e.data as CursorData);
    if (e.type !== EV.routineRan) return;
    const d = e.data as Ran;
    db.prepare(
      "INSERT INTO view_routine_runs (project_id, routine_id, name, due, chat_id) VALUES (?, ?, ?, ?, ?)",
    ).run(d.projectId, d.routineId, d.name, d.due, d.chatId ?? null);
  },
  lastDue(db, projectId, routineId) {
    const r = db
      .prepare("SELECT max(due) AS due FROM view_routine_runs WHERE project_id = ? AND routine_id = ?")
      .get(projectId, routineId) as { due: string | null };
    return r.due;
  },
  threads(db) {
    const rows = db
      .prepare("SELECT chat_id AS chatId, name FROM view_routine_runs WHERE chat_id IS NOT NULL")
      .all() as { chatId: string; name: string }[];
    return new Map(rows.map((r) => [r.chatId, r.name]));
  },
  cursor(db, projectId, routineId) {
    const r = db
      .prepare(
        `SELECT schedule AS "when", after_id AS afterId, attempted_at AS attemptedAt
         FROM view_routine_cursors WHERE project_id = ? AND routine_id = ?`,
      )
      .get(projectId, routineId) as RoutineCursor | undefined;
    return r ?? null;
  },
};

type CursorData = RoutineCursor & { projectId: string; routineId: string };

function saveCursor(db: Db, c: CursorData): void {
  db.prepare(
    `INSERT OR REPLACE INTO view_routine_cursors (project_id, routine_id, schedule, after_id, attempted_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(c.projectId, c.routineId, c.when, c.afterId, c.attemptedAt);
}
