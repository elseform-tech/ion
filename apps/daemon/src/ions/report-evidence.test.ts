import { EV } from "@ion/schema";
import { expect, it } from "vitest";
import { EventStore, openDb } from "../store/index.js";
import { workerReportEvidence } from "./report-evidence.js";

// Ion performance audit, Dec 2026: a completed worker reply beyond the first page disappeared.
it("reviews a run beyond the first 10,000 events", () => {
  const db = openDb(":memory:");
  try {
    const store = new EventStore(db);
    const base = { chatId: "c", runId: "r", origin: "adapter" as const, data: { text: "ok" } };
    for (let i = 0; i < 10000; i++) store.append({ ...base, type: EV.messageDelta });
    store.append({ ...base, type: EV.messageCompleted });
    expect(workerReportEvidence(store, "c", "r").reply).toBe("ok");
  } finally {
    db.close();
  }
});
