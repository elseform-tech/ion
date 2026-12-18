import { EV } from "@ion/schema";
import { expect, it } from "vitest";
import { workerReportEvidence } from "../ions/report-evidence.js";
import { type Db, EventStore, openDb } from "./index.js";

// In-memory pagination fixture. Write one full page in a single transaction before the final real append.
function seedDeltaPage(db: Db, chatId: string, runId: string) {
  const insert = db.prepare(
    "INSERT INTO events (id, stream, chat_id, run_id, seq, ts, origin, type, data) VALUES (?, ?, ?, ?, ?, ?, 'adapter', ?, ?)",
  );
  const ts = new Date().toISOString();
  db.transaction(() => {
    for (let seq = 1; seq <= 10_000; seq++)
      insert.run(
        String(seq).padStart(26, "0"),
        `run:${runId}`,
        chatId,
        runId,
        seq,
        ts,
        EV.messageDelta,
        '{"text":"ok"}',
      );
  })();
}

// Ion performance audit, Dec 2026: a completed worker reply beyond the first page disappeared.
it("reviews a run beyond the first 10,000 events", () => {
  const db = openDb(":memory:");
  try {
    const store = new EventStore(db);
    const base = { chatId: "c", runId: "r", origin: "adapter" as const, data: { text: "ok" } };
    seedDeltaPage(db, base.chatId, base.runId);
    expect(store.append({ ...base, type: EV.messageCompleted }).seq).toBe(10_001);
    expect(workerReportEvidence(store, "c", "r").reply).toBe("ok");
  } finally {
    db.close();
  }
});
