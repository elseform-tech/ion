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

// Native Shop tour, Dec 16: the ion received no checks for a successful Playwright/skill lookup.
it("reports bounded app observations without copying skill instructions or crediting failed calls", () => {
  const db = openDb(":memory:");
  try {
    const store = new EventStore(db);
    const base = { chatId: "c", runId: "r", origin: "adapter" as const };
    const tool = (name: string, text: string, ok?: boolean) => {
      const toolId = name;
      store.append({ ...base, type: EV.toolStarted, data: { toolId, name, kind: "other", summary: "" } });
      store.append({ ...base, type: EV.toolOutput, data: { toolId, text } });
      if (ok !== undefined)
        store.append({ ...base, type: EV.toolFinished, data: { toolId, ok, summary: null } });
    };
    tool("skill", '<skill_content name="dispatch-stamp">Private instructions', true);
    tool("playwright_browser_navigate", "### Page\n- Page Title: East\n- Page URL: private", true);
    tool("playwright_browser_snapshot", "### Page\n- Page Title: Wrong", false);
    tool("ion_connected_app", "Never finished");
    const { checks } = workerReportEvidence(store, "c", "r");
    expect(checks).toContain("dispatch-stamp");
    expect(checks).toContain("East");
    expect(checks).toContain("tool failed");
    expect(checks).not.toMatch(/private|wrong|ion_connected_app/i);
  } finally {
    db.close();
  }
});
