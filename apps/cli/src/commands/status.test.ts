import type { AgentUsage } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { agentLines, modelLines, usageLines } from "./status.js";

const none = { tokens: 0, costUsd: 0 };
const usage = (harness: string, label: string, u: Partial<AgentUsage> = {}): AgentUsage => ({
  harness,
  label,
  billing: null,
  today: none,
  week: none,
  windows: [],
  limitedUntil: null,
  ...u,
});
const local = (h: number, m = 0) => new Date(2026, 10, 21, h, m);

// The user, 2026-11-21: `ion status` shows each agent's usage in one line, the same as Settings → Agents.
describe("ion status: one line per agent", () => {
  it("a Codex window snapshot is stored and shown", () => {
    const windows = [{ name: "5 h", usedPercent: 62, resetsAt: local(14, 20).toISOString() }];
    expect(agentLines([usage("codex", "Codex", { windows })], local(12))).toEqual([
      "Codex · 62% of 5 h · resets 14:20",
    ]);
  });

  it("a limit error marks the agent limited until its reset", () => {
    const u = usage("claude-code", "Claude Code", { limitedUntil: local(16).toISOString() });
    expect(agentLines([u], local(12))).toEqual(["Claude Code · limited until 16:00"]);
  });

  it("billing comes from the sign-in, and a missing gauge shows No usage info", () => {
    const list = [
      usage("opencode", "opencode", { billing: "free" }),
      usage("grok-build", "Grok Build", { billing: "subscription" }),
    ];
    expect(agentLines(list, local(12))).toEqual(["opencode · Free", "Grok Build · No usage info"]);
  });
});

// Plan 22 Task 1 (2026-11-28): `ion status` ends with what ion's own work cost this week, as Settings → Agents says it.
describe("ion status: ion's own use", () => {
  it("follows the agents' lines, and says nothing with none", () => {
    const list = [usage("opencode", "opencode", { billing: "free" })];
    const own = { tokens: 2400, by: [{ purpose: "ions" as const, tokens: 2400 }] };
    expect(usageLines(list, own, local(12))).toEqual([
      "opencode · Free",
      "ion's own use this week: 2k tokens · ions 100%",
    ]);
    expect(usageLines(list, { tokens: 0, by: [] }, local(12))).toEqual(["opencode · Free"]);
    expect(usageLines(list, null, local(12))).toEqual(["opencode · Free"]);
    // Plan 22 tour, 2026-11-29: use from before purposes isn't counted; only that: no line.
    expect(usageLines(list, { tokens: 900, by: [{ purpose: "other", tokens: 900 }] }, local(12))).toEqual([
      "opencode · Free",
    ]);
    const mixed = {
      tokens: 9000,
      by: [
        { purpose: "other" as const, tokens: 7000 },
        { purpose: "judge" as const, tokens: 2000 },
      ],
    };
    expect(usageLines(list, mixed, local(12)).at(-1)).toBe("ion's own use this week: 2k tokens · judge 100%");
  });
});

// Plan 25: the status card distinguishes adapter tiers from measured prices.
it("labels the sources for model strength and cost", () => {
  expect(
    modelLines([
      usage("opencode", "opencode", {
        models: [{ id: "local/test", label: "Test", tier: 40, medianUsd: 0.003 }],
      }),
    ]),
  ).toEqual(["opencode · Test · adapter tier 40 · $0.003 median per run"]);
});

// Native tour, 2026-12-03: a free opencode turn hit its limit and hid the account's live Go allowance.
it("keeps the opencode Go account visible when an individual model reports a limit", () => {
  const resetsAt = local(16).toISOString();
  const go = usage("opencode", "opencode", {
    billing: "subscription",
    plan: "Go",
    limitedUntil: resetsAt,
    windows: [{ name: "week", provider: "opencode-go", usedPercent: 4, resetsAt }],
  });
  expect(agentLines([go], local(12))).toEqual(["opencode · Go · 4% of week · resets 16:00"]);
});
