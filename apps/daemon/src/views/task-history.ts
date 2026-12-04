import { EV, type ExitedTaskInfo, type IonEvent } from "@ion/schema";
import type { Db, View } from "../store/index.js";

const LIMIT = 20;
const OUTPUT_LIMIT = 4000;

type TaskEvent = IonEvent & { chatId: string; runId: string };

function start(db: Db, e: TaskEvent): void {
  const d = e.data as { toolId: string; kind: string; name: string; summary: string };
  if (d.kind !== "command" || d.name === "BashOutput" || d.name === "KillShell") return;
  db.prepare(
    `INSERT OR IGNORE INTO view_task_history (id, chat, run, tool, command, started)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(e.id, e.chatId, e.runId, d.toolId, d.summary, e.ts);
}

function output(db: Db, e: TaskEvent): void {
  const d = e.data as { toolId: string; text: string };
  db.prepare(
    `UPDATE view_task_history SET output = substr(output || ?, -?)
     WHERE run = ? AND tool = ? AND finished IS NULL`,
  ).run(d.text.replaceAll("\0", ""), OUTPUT_LIMIT, e.runId, d.toolId);
}

function finish(db: Db, e: TaskEvent): void {
  const d = e.data as {
    toolId: string;
    summary: string | null;
    ok: boolean;
    exitCode?: number;
    background?: true;
  };
  if (d.background) {
    db.prepare("DELETE FROM view_task_history WHERE run = ? AND tool = ? AND finished IS NULL").run(
      e.runId,
      d.toolId,
    );
    return;
  }
  const changed = db
    .prepare(
      `UPDATE view_task_history SET finished = ?, finish_id = ?, command = coalesce(nullif(?, ''), command),
     ok = ?, exit_code = ? WHERE run = ? AND tool = ? AND finished IS NULL`,
    )
    .run(e.ts, e.id, d.summary, Number(d.ok), d.exitCode ?? null, e.runId, d.toolId).changes;
  if (!changed) return;
  db.prepare(
    `DELETE FROM view_task_history WHERE id IN (
       SELECT id FROM view_task_history WHERE chat = ? AND finish_id IS NOT NULL
       ORDER BY finish_id DESC LIMIT -1 OFFSET ?
     )`,
  ).run(e.chatId, LIMIT);
}

function apply(db: Db, e: TaskEvent): void {
  switch (e.type) {
    case EV.toolStarted:
      start(db, e);
      break;
    case EV.toolOutput:
      output(db, e);
      break;
    case EV.toolFinished:
      finish(db, e);
      break;
    case EV.runFinished:
      db.prepare("DELETE FROM view_task_history WHERE run = ? AND finished IS NULL").run(e.runId);
      break;
  }
}

type Row = {
  id: string;
  command: string;
  started: string;
  finished: string;
  output: string;
  ok: number;
  exit_code: number | null;
};

function elapsed(started: string, finished: string): string {
  const ms = Math.max(0, Date.parse(finished) - Date.parse(started));
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** Recent completed commands. The events already carry the run's redacted command and output. */
export const taskHistoryView: View & { list(db: Db, chatId: string): ExitedTaskInfo[] } = {
  name: "task_history",
  tables: ["view_task_history"],
  migrate(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS view_task_history (
      id TEXT PRIMARY KEY, chat TEXT NOT NULL, run TEXT NOT NULL, tool TEXT NOT NULL,
      command TEXT NOT NULL, started TEXT NOT NULL, finished TEXT, finish_id TEXT,
      ok INTEGER, exit_code INTEGER, output TEXT NOT NULL DEFAULT '', UNIQUE(run, tool)
    );
    CREATE INDEX IF NOT EXISTS view_task_history_recent ON view_task_history(chat, finish_id DESC)`);
  },
  reset(db) {
    db.exec("DELETE FROM view_task_history");
  },
  apply(db, e) {
    if (e.chatId && e.runId && !e.chatId.startsWith("ion:")) apply(db, e as TaskEvent);
  },
  list(db, chatId) {
    const rows = db
      .prepare(
        `SELECT id, command, started, finished, ok, exit_code, output FROM view_task_history
       WHERE chat = ? AND finish_id IS NOT NULL ORDER BY finish_id DESC`,
      )
      .all(chatId) as Row[];
    return rows.map(({ id, command, started, finished, ok, exit_code, output }) => ({
      status: "exited",
      id,
      command,
      elapsed: elapsed(started, finished),
      ok: exit_code === null ? Boolean(ok) : exit_code === 0,
      ...(exit_code === null ? {} : { exitCode: exit_code }),
      ...(output ? { output } : {}),
    }));
  },
};
