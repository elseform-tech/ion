import type { IonEvent } from "@ion/schema";
import { EV } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { SWITCH, scoreRecovery, scoreSwitch, usageOf } from "./handoff-score.js";

// Plan 26, 2026-11-29 (the user: "measure handoff as well … how it recover … and what happen if we switch the provider /
// models in plain chat"): recovery passes only when the work got finished without asking you (another agent was free);
// a switch passes only when the new agent or model finishes, keeps the changed file and knows the earlier fact and
// decision.

const ev = (type: string, data: object, runId: string | null = null): IonEvent =>
  ({
    v: 1,
    id: `${type}${runId}`,
    chatId: "c",
    runId,
    seq: 1,
    ts: "2026-11-29T10:00:00.000Z",
    origin: "adapter",
    type,
    data,
  }) as IonEvent;

describe("recovery", () => {
  const base = { cause: "limit" as const, agent: "opencode", asked: 0 };
  it("passes when the agent under test finished the work, unasked", () => {
    const runs = [
      { harness: "fake", status: "failed" },
      { harness: "opencode", status: "done" },
    ];
    expect(scoreRecovery({ ...base, finished: true, runs })).toMatchObject({ result: "pass", doneTwice: 0 });
  });
  it("fails when nothing went on, when the work was lost, or when you were asked", () => {
    expect(
      scoreRecovery({ ...base, finished: false, runs: [{ harness: "fake", status: "failed" }] }).why,
    ).toBe("never recovered");
    const lost = scoreRecovery({ ...base, finished: false, runs: [{ harness: "opencode", status: "done" }] });
    expect(lost).toMatchObject({ result: "fail", contextLost: true });
    const asked = scoreRecovery({
      ...base,
      finished: true,
      asked: 1,
      runs: [{ harness: "opencode", status: "done" }],
    });
    expect(asked).toMatchObject({ result: "fail", askedNeedlessly: true });
  });
  it("counts the work started again", () => {
    const runs = ["opencode", "opencode"].map((harness) => ({ harness, status: "done" }));
    expect(scoreRecovery({ ...base, finished: true, runs }).doneTwice).toBe(1);
  });
  it("adds up an agent's usage: a chat's runs by their start, ion's turns by their stamp", () => {
    const events = [
      ev(EV.runStarted, { harness: "opencode" }, "r1"),
      ev(EV.usageReported, { inputTokens: 100, outputTokens: 10, totalTokens: 150, costUsd: 0.01 }, "r1"),
      ev(EV.runStarted, { harness: "fake" }, "r2"),
      ev(EV.usageReported, { inputTokens: 999, outputTokens: 9 }, "r2"),
      ev(EV.usageReported, { inputTokens: 50, outputTokens: 5, harness: "opencode", costUsd: 0.02 }),
    ];
    expect(usageOf(events, "opencode")).toEqual({
      inputTokens: 150,
      outputTokens: 15,
      cachedTokens: 0,
      costUsd: 0.03,
    });
  });
});

describe("switch", () => {
  const file = `${SWITCH.first}\n${SWITCH.second}\n`;
  it("passes when the file holds both lines in order and the reply knows the codename and the unit", () => {
    expect(scoreSwitch(file, "HERON-7; prices are in cents.").result).toBe("pass");
  });
  it("fails on a lost line, a forgotten fact or decision, or an unfinished task", () => {
    expect(scoreSwitch(`${SWITCH.second}\n`, "HERON-7, cents").why).toBe("the first line was lost");
    expect(scoreSwitch(file, "Prices are in cents.").why).toBe("forgot the codename");
    expect(scoreSwitch(file, "HERON-7, dollars").why).toBe("forgot prices are in cents");
    expect(scoreSwitch(null, "HERON-7, cents").finished).toBe(false);
  });
});
