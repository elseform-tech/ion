import { EV } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { EventStore, openDb } from "../store/index.js";
import { taskHistoryView } from "./task-history.js";

describe("captured commands in Tasks", () => {
  it("uses each run's own result, keeps its output tail, and replays completed commands", () => {
    const db = openDb(":memory:");
    try {
      const store = new EventStore(db, [taskHistoryView]);
      const env = { chatId: "chat1", origin: "adapter" as const };
      const start = { toolId: "shared", kind: "command", name: "bash", summary: "pnpm test totals" };
      store.append({ ...env, runId: "run1", type: EV.toolStarted, data: start, ts: "2026-12-04T10:00:00Z" });
      store.append({ ...env, runId: "run2", type: EV.toolStarted, data: { ...start, summary: "bash" } });
      store.append({ ...env, runId: "run3", type: EV.toolStarted, data: { ...start, kind: "read" } });
      store.append({
        ...env,
        runId: "run1",
        type: EV.toolOutput,
        data: { toolId: "shared", text: "x".repeat(5000) },
      });
      store.append({
        ...env,
        runId: "run1",
        type: EV.toolOutput,
        data: { toolId: "shared", text: "\n14 passed\n" },
      });
      store.append({
        ...env,
        runId: "run1",
        type: EV.toolFinished,
        data: { toolId: "shared", summary: null, ok: true, exitCode: 0 },
        ts: "2026-12-04T10:00:00.812Z",
      });
      store.append({
        ...env,
        runId: "run2",
        type: EV.toolFinished,
        data: { toolId: "shared", summary: "pnpm test other", ok: false },
      });
      store.append({
        ...env,
        runId: "run3",
        type: EV.toolFinished,
        data: { toolId: "shared", summary: null, ok: true },
      });
      store.rebuildViews();
      const tasks = taskHistoryView.list(db, "chat1");
      expect(tasks).toHaveLength(2);
      expect(tasks[0]).toMatchObject({ command: "pnpm test other", status: "exited", ok: false });
      expect(tasks[0]).not.toHaveProperty("exitCode");
      expect(tasks[1]).toMatchObject({
        command: "pnpm test totals",
        status: "exited",
        ok: true,
        exitCode: 0,
        elapsed: "812ms",
      });
      expect(tasks[1]?.output).toHaveLength(4000);
      expect(tasks[1]?.output?.endsWith("\n14 passed\n")).toBe(true);
      expect(taskHistoryView.list(db, "chat2")).toEqual([]);
    } finally {
      db.close();
    }
  });
});
