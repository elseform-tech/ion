import { EV } from "@ion/schema";
import { expect, it } from "vitest";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { costBefore, ledgerCostBefore, withSession } from "./kept.js";

const started = (store: EventStore, runId: string, sessionId: string) =>
  store.append({
    ...{ chatId: "c1", runId, origin: "adapter" },
    type: EV.runStarted,
    data: { harness: "opencode", model: "m", effort: null, authMethod: null, sessionId },
  });
const used = (store: EventStore, runId: string, cost: object) =>
  store.append({
    ...{ chatId: "c1", runId, origin: "adapter" },
    type: EV.usageReported,
    data: { model: "m", inputTokens: 1, outputTokens: 1, ...cost },
  });

// Plan 24 live check, 2026-11-29: opencode reports a session's running cost, so each follow-up counted everything
// before it again. A resumed session is told what it had cost: its last reported total.
it("a session's cost so far is its last reported total, never another session's", () => {
  const store = new EventStore(openDb(":memory:"), allViews);
  expect(costBefore(store, "c1", "s1")).toBeUndefined();
  started(store, "r1", "s1");
  used(store, "r1", { costUsd: 0.0026, sessionCostUsd: 0.0026 });
  started(store, "r2", "s1");
  used(store, "r2", { costUsd: 0.00015, sessionCostUsd: 0.00275 });
  started(store, "r3", "s2");
  used(store, "r3", { costUsd: 0.001, sessionCostUsd: 0.001 });
  expect(costBefore(store, "c1", "s1")).toBeCloseTo(0.00275, 9);
  expect(costBefore(store, "c1", "s2")).toBeCloseTo(0.001, 9);
  // A run that reported no cost leaves the total before it.
  started(store, "r4", "s2");
  used(store, "r4", { costUsd: null });
  expect(costBefore(store, "c1", "s2")).toBeCloseTo(0.001, 9);
});

it("a session from before ion kept totals: its last cost was the total", () => {
  const store = new EventStore(openDb(":memory:"), allViews);
  started(store, "r1", "s1");
  used(store, "r1", { costUsd: 0.0026 });
  started(store, "r2", "s1");
  used(store, "r2", { costUsd: 0.0027 });
  expect(costBefore(store, "c1", "s1")).toBeCloseTo(0.0027, 9);
});

// The same for an ion's turns, whose usage is kept only in the agents' ledger: stamped with its session.
it("an ion's session's cost so far is its last total in the ledger", () => {
  const store = new EventStore(openDb(":memory:"), allViews);
  const usage = (cost: object) => ({
    ...{ chatId: null, runId: "t1", origin: "adapter" as const, type: EV.usageReported },
    data: { model: "m", inputTokens: 1, outputTokens: 1, harness: "opencode", ...cost },
  });
  // Only a running total is stamped: a turn's own cost (Grok's) names no session.
  expect(withSession(usage({ costUsd: 0.05 }), "s1").data).not.toHaveProperty("sessionId");
  store.append(withSession(usage({ costUsd: 0.004, sessionCostUsd: 0.004 }), "s1"));
  store.append(withSession(usage({ costUsd: 0.001, sessionCostUsd: 0.005 }), "s1"));
  store.append(withSession(usage({ costUsd: 0.002, sessionCostUsd: 0.002 }), "s2"));
  expect([
    ledgerCostBefore(store, "s1"),
    ledgerCostBefore(store, "s2"),
    ledgerCostBefore(store, "s3"),
  ]).toEqual([0.005, 0.002, undefined]);
});
