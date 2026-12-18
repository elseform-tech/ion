import { EV, type IonEvent } from "@ion/schema";
import { expect, it } from "vitest";
import { efficiency, taskMetrics } from "./ion-efficiency.js";

const event = (
  type: IonEvent["type"],
  data: IonEvent["data"],
  runId: string | null = "a",
  chatId = "ion:docs",
): IonEvent => ({
  type,
  data,
  chatId,
  runId,
  origin: "daemon",
  v: 1,
  id: "1",
  seq: 1,
  ts: "2026-12-17T00:00:00Z",
});

// Dec 17, Phase 1: the same clarification could appear in both ion conversations.
it("counts receipts once, reports repeated lookups and distinguishes relays from reviews", () => {
  const report = { text: "Checked", card: { kind: "projectReport" } };
  const lookup = { name: "list", input: '{"scope":"one"}' };
  const metrics = taskMetrics(
    [
      event(EV.ionHeard, { text: "Help" }, null),
      event(EV.chatCreated, { by: "ion" }),
      event(EV.ionSaid, report),
      event(EV.ionSaid, report, null, "ion:chief"),
      event(EV.ionSaid, { text: "Which file?", answers: "1" }),
      event(
        EV.ionSaid,
        { text: "Which file?", card: { kind: "verification", clarification: "question" } },
        "b",
        "ion:chief",
      ),
      event(EV.toolStarted, lookup),
      event(EV.toolStarted, lookup, "b"),
      event(EV.toolStarted, { name: "list", input: "{}" }),
      event(EV.toolStarted, { name: "list" }),
      event(EV.usageReported, { harness: "fake", inputTokens: 110, outputTokens: 30, costUsd: 1 }),
      event(EV.usageReported, { harness: "live", inputTokens: 10, outputTokens: 7, costUsd: 0 }),
    ],
    "live",
    "docs",
    123,
  );
  expect(metrics).toMatchObject({
    workerStarts: 1,
    reviewTurns: 1,
    toolCalls: 4,
    unkeyedCalls: 1,
    repeatedCalls: 1,
    duplicateMessages: 2,
    targetReplies: 1,
    questionMessages: 2,
    tokens: 17,
    usd: 0,
    ms: 123,
  });
  expect(JSON.stringify(metrics)).not.toContain("scope");
});
it("keeps historical or missing evidence separate from measured zero and includes errors in p95", () => {
  const metrics = taskMetrics([], "live", "docs", 0);
  expect(metrics).toMatchObject({ tokens: null, usd: null, workerStarts: 0 });
  expect(efficiency([])).toBeNull();
  const rows = Array.from({ length: 20 }, (_, i) => ({
    efficiency: { ...metrics, ms: i + 1 },
    result: i < 18 ? "pass" : "error",
  }));
  expect(efficiency([...rows, {}])).toMatchObject({ observed: 20, missing: 1, p95Ms: 19, passed: 18 });
});
it("separates explicitly direct tasks from required handoffs", () => {
  const metrics = { ...taskMetrics([], "live", "docs", 123), workerStarts: 1 };
  expect(
    efficiency([
      { efficiency: metrics, id: "decide-project-read", result: "fail" },
      { efficiency: metrics, id: "decide-chief-work", result: "pass" },
    ]),
  ).toMatchObject({ directTasks: 1, unexpectedWorkerStarts: 1 });
});
