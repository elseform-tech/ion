import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, saveUserConfig, type UserConfig } from "@ion/config";
import type { AgentUsage, NewEvent } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { routeBy, usualAgent } from "./routing.js";

const NONE = { tokens: 0, costUsd: 0 };
const usage = (harness: string, label: string, more: Partial<AgentUsage> = {}): AgentUsage => ({
  ...{ harness, label, billing: "subscription", today: NONE, week: NONE, windows: [], limitedUntil: null },
  ...more,
});
const config = (routing: Partial<UserConfig["routing"]>, more: Partial<UserConfig> = {}): UserConfig => ({
  ...DEFAULT_CONFIG,
  ...more,
  routing: { ...DEFAULT_CONFIG.routing, ...routing },
});
/** A database with ion's views (the store makes them). */
const db = () => {
  const d = openDb(":memory:");
  new EventStore(d, allViews).rebuildViews();
  return d;
};

/** Past chats in `default` on opencode, each a short change that took `tokens` in all. */
function past(d: ReturnType<typeof db>, tokens: number[]) {
  const store = new EventStore(d, allViews);
  tokens.forEach((t, i) => {
    const [chatId, runId] = [`c${i}`, `r${i}`];
    const add = (type: string, data: object, origin = "daemon") =>
      store.append({
        chatId,
        runId: type.startsWith("chat") || type === "message.sent" ? null : runId,
        origin,
        type,
        data,
      } as NewEvent);
    add("chat.created", { title: "t", projectId: "default" });
    add("message.sent", { text: "Add a line to notes.md" });
    add("run.started", { harness: "opencode", model: "m", effort: null, authMethod: null }, "adapter");
    add("usage.reported", { model: "m", inputTokens: t - 10, outputTokens: 10, totalTokens: t }, "adapter");
    add("run.finished", { status: "done" });
  });
}

// The user, 2026-11-24: two model settings and the rest automatic. Automatic (Pick by usage, always on) picks a chat's
// agent when none is set: ready, not limited, with room left, free or subscription before pay-per-use, Claude Code
// last unless it's the only one, never one you avoid.
describe("Automatic", () => {
  // Review of fb615b0, 2026-11-23: the estimate it works out for its pick is handed back (the brain pill's hover).
  it("hands back what the request usually takes on the agent it picked", () => {
    const d = db();
    past(d, [1000, 2000, 3000, 4000, 5000]);
    const r = routeBy(DEFAULT_CONFIG, [usage("opencode", "opencode", { billing: "free" })], {
      db: d,
      text: "Add a test",
    });
    expect(r?.estimate).toEqual({ unit: "tokens", low: 3000, high: 5000 });
  });

  it("picks a chat's agent and says why", () => {
    const now = new Date();
    const soon = new Date(now.getTime() + 3600_000).toISOString();
    const list = [
      usage("codex", "Codex", { windows: [{ name: "5h", usedPercent: 91, resetsAt: soon }] }),
      usage("claude-code", "Claude Code"),
      usage("opencode", "opencode", { billing: "free" }),
    ];
    const c = config({ order: ["codex", "opencode"] });
    expect(routeBy(c, list, { db: db(), now })).toEqual({
      harness: "opencode",
      reason: "On opencode — free and enough for this",
    });
  });

  // December 6: the fallback order should not select the primary agent for an Automatic chat.
  it("uses the saved order for replacements, leaving the initial choice to Automatic", () => {
    const list = [
      usage("codex", "Codex", { models: [{ id: "local/codex", label: "Codex", tier: 90 }] }),
      usage("opencode", "opencode", { models: [{ id: "local/fast", label: "Fast", tier: 90 }] }),
      usage("grok-build", "Grok Build", { models: [{ id: "local/grok", label: "Grok", tier: 90 }] }),
    ];
    const saved = config({ order: ["grok-build", "opencode", "codex"] });
    const auto = {
      db: db(),
      thread: true,
      defaults: new Map([
        ["codex", "local/codex"],
        ["opencode", "local/fast"],
        ["grok-build", "local/grok"],
      ]),
    };
    expect(routeBy(saved, list, auto)?.harness).toBe(routeBy(DEFAULT_CONFIG, list, auto)?.harness);
    expect(
      routeBy(saved, list, { ...auto, rejected: { harness: "codex", model: "local/codex" } })?.harness,
    ).toBe("grok-build");
  });

  it("puts Claude Code last unless it's the only one, and never picks one you avoid", () => {
    const list = [usage("claude-code", "Claude Code"), usage("codex", "Codex", { billing: "api" })];
    expect(routeBy(config({ order: ["claude-code"] }), list, { db: db() })?.harness).toBe("codex");
    expect(routeBy(DEFAULT_CONFIG, [usage("claude-code", "Claude Code")], { db: db() })?.harness).toBe(
      "claude-code",
    );
    const avoid = { agents: { codex: { avoid: true } } };
    expect(routeBy(config({}, avoid), list, { db: db() })?.harness).toBe("claude-code");
  });
});

// Plan 25: the delegation's chosen model and the basis for the choice reach the run.
it("pairs a high-effort delegation with a named model and its source", () => {
  const cheap = usage("opencode", "opencode", {
    models: [{ id: "local/light", label: "Light", tier: 40, medianUsd: 0.003 }],
  });
  const capable = usage("codex", "Codex", {
    models: [{ id: "strong", label: "Strong", tier: 90, medianUsd: 0.05 }],
  });
  const picked = routeBy(config({ order: ["opencode", "codex"] }), [cheap, capable], {
    db: db(),
    effort: "high",
    thread: true,
  });
  expect(picked).toMatchObject({
    harness: "codex",
    model: "strong",
    reason: expect.stringContaining("Strong · adapter tier 90 · $0.05 median per run"),
  });
});

// Native delegation review, 2026-12-03: ion chose the agent's default without comparing its models.
it("chooses the lower allowance rates when both models fit the work", () => {
  const agent = usage("opencode", "opencode", {
    models: [
      { id: "local/default", label: "Default", tier: 40, price: { input: 2, output: 4, allowance: true } },
      { id: "local/economy", label: "Economy", tier: 40, price: { input: 1, output: 3, allowance: true } },
      { id: "local/unrated", label: "Unrated", price: { input: 0, output: 0 } },
    ],
  });
  const result = routeBy(DEFAULT_CONFIG, [agent], {
    db: db(),
    defaults: new Map([["opencode", "local/default"]]),
    thread: true,
  });
  expect(result).toMatchObject({
    harness: "opencode",
    model: "local/economy",
    reason: expect.stringContaining("lower allowance rates"),
  });
});

it("uses the backed-up model when the cheaper model's own window is capped", () => {
  const agent = usage("codex", "Codex", {
    windows: [{ name: "week", model: "local/default", usedPercent: 100, resetsAt: null, status: "limited" }],
    models: [
      { id: "local/default", label: "Default", tier: 90, medianUsd: 0.01 },
      { id: "local/backup", label: "Backup", tier: 90, medianUsd: 0.02 },
    ],
  });
  const result = routeBy(DEFAULT_CONFIG, [agent], {
    db: db(),
    defaults: new Map([["codex", "local/default"]]),
    thread: true,
    effort: "high",
  });
  expect(result?.model).toBe("local/backup");
});

it("prefers the standard rate for a model offered in two service modes", () => {
  const agent = usage("grok-build", "Grok Build", {
    models: [
      { id: "local/fast", label: "Fast", tier: 80, quotaRate: "premium" },
      { id: "local/standard", label: "Standard", tier: 80, quotaRate: "standard" },
    ],
  });
  const route = (model: string) =>
    routeBy(DEFAULT_CONFIG, [agent], {
      db: db(),
      defaults: new Map([["grok-build", model]]),
      thread: true,
    });
  const expected = {
    model: "local/standard",
    reason: expect.stringContaining("standard quota rate"),
  };
  expect(route("local/fast")).toMatchObject(expected);
  expect(route("local/standard")).toMatchObject(expected);
});

it("keeps the stronger default for high-effort work when the alternative is cheaper", () => {
  const agent = usage("codex", "Codex", {
    models: [
      { id: "local/default", label: "Default", tier: 90, medianUsd: 0.03 },
      { id: "local/cheaper", label: "Cheaper", tier: 80, medianUsd: 0.01 },
    ],
  });
  const result = routeBy(DEFAULT_CONFIG, [agent], {
    db: db(),
    defaults: new Map([["codex", "local/default"]]),
    thread: true,
    effort: "high",
  });
  expect(result?.model).toBe("local/default");
});

// Delegation review, 2026-12-03: a simple heading lookup was routed to the frontier default.
it("saves the frontier model for high effort or work beyond one lookup", () => {
  const agent = usage("codex", "Codex", {
    models: [
      { id: "local/default", label: "Default", tier: 90 },
      { id: "local/light", label: "Light", tier: 40, lookup: true },
    ],
  });
  const lookup = "Read README.md and reply with the first heading. Do not edit any files.";
  const route = (text: string, effort?: "high") =>
    routeBy(DEFAULT_CONFIG, [agent], {
      db: db(),
      defaults: new Map([["codex", "local/default"]]),
      thread: true,
      text,
      ...(effort ? { effort } : {}),
    });
  expect(route(lookup)).toMatchObject({
    model: "local/light",
    reason: expect.stringContaining("a lighter model fits this lookup"),
  });
  expect(
    route(
      "Plan 25, step one only. Read README.md in this project and reply with the first heading. Do not edit any files. Do not do any other step of Plan 25. Done when you have replied with the first heading.",
    ),
  ).toMatchObject({ model: "local/light" });
  expect(
    route(
      "Plan 25, step one only. Read README.md in this project and reply with its first heading. Do not edit any files, and do not begin step two (the billing docs rewrite). You're done when you have posted the README.md's first heading in your reply.",
    ),
  ).toMatchObject({ model: "local/light" });
  expect(route(lookup, "high")?.model).toBe("local/default");
  expect(
    route(
      "Plan 25, step one only: Read README.md in this project and reply with its first heading (the first Markdown heading line, verbatim). Do not edit, create, or delete any files. Do not do step two (rewriting billing docs). You're done when you've posted the README's first heading in your final reply.",
    ),
  ).toMatchObject({ model: "local/light" });
  expect(route(lookup + " Diagnose why the sidebar crashes.")?.model).toBe("local/default");
});
// Catalog recovery: a stale model listing can still return the ID the provider just rejected.
it("routes around a rejected model even while it stays in the catalog", () => {
  const agents = [
    usage("codex", "Codex", { models: [{ id: "local/old", label: "Old", tier: 90 }] }),
    usage("grok-build", "Grok Build", { models: [{ id: "local/current", label: "Current", tier: 90 }] }),
  ];
  const result = routeBy(config({ order: ["codex", "grok-build"] }), agents, {
    db: db(),
    defaults: new Map([
      ["codex", "local/old"],
      ["grok-build", "local/current"],
    ]),
    thread: true,
    effort: "high",
    rejected: { harness: "codex", model: "local/old" },
  });
  expect(result).toMatchObject({ harness: "grok-build", model: "local/current" });
});

it("uses the new catalog default for routine work without rating it for high effort", () => {
  const agents = [usage("codex", "Codex", { models: [{ id: "local/new", label: "New" }] })];
  const route = {
    db: db(),
    defaults: new Map([["codex", "local/new"]]),
    thread: true,
    rejected: { harness: "codex", model: "local/old" },
  };
  expect(routeBy(DEFAULT_CONFIG, agents, route)).toMatchObject({ model: "local/new" });
  expect(routeBy(DEFAULT_CONFIG, agents, { ...route, effort: "high" })).toBeNull();
});

it("keeps an unnamed default from outranking an available replacement", () => {
  const agents = [
    usage("codex", "Codex"),
    usage("grok-build", "Grok Build", { models: [{ id: "local/current", label: "Current" }] }),
  ];
  expect(
    routeBy(config({ order: ["codex", "grok-build"] }), agents, {
      db: db(),
      defaults: new Map([["grok-build", "local/current"]]),
      thread: true,
      rejected: { harness: "opencode", model: "local/gone" },
    }),
  ).toMatchObject({ harness: "grok-build", model: "local/current" });
});

// PR #119 review: when the router had no candidate, a brand-new chat still used the saved fallback order.
it("uses the saved order only when replacing a chat's unavailable agent", () => {
  const file = join(mkdtempSync(join(tmpdir(), "ion-route-order-")), "config.toml");
  saveUserConfig(file, config({ order: ["codex", "grok-build"] }));
  const ready = ["grok-build", "codex"];
  expect(usualAgent(file, ready, null)).toBe("grok-build");
  expect(usualAgent(file, ready, "opencode")).toBe("codex");
});
