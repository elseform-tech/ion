import { afterEach, describe, expect, it } from "vitest";
import {
  agentOrder,
  agentsWithoutAfter,
  byPreference,
  defaultAgent,
  getHarness,
  listedHarnessIds,
} from "./registry.js";

const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
});

// The user, 2026-11-19: the fake agent showed in the app's agent pickers. It's for tests and the tour only; the app
// lists it in debug mode (ION_DEBUG=1).
describe("the agents ion lists", () => {
  it("leaves out the fake agent, which still runs for tests and the tour", () => {
    process.env.ION_ALLOW_FAKE = "1";
    delete process.env.ION_DEBUG;
    expect(listedHarnessIds()).not.toContain("fake");
    expect(listedHarnessIds()).toContain("opencode");
    expect(getHarness("fake")).not.toBeNull();
  });

  it("lists it in debug mode", () => {
    process.env.ION_ALLOW_FAKE = "1";
    process.env.ION_DEBUG = "1";
    expect(listedHarnessIds()).toContain("fake");
  });
});

// The user, 2026-11-19: only a ready agent is a default; `ion ask` without --harness always meant Claude Code.
describe("the default agent", () => {
  it("is the chat's own while it's ready, else the first ready (quota-friendly first)", () => {
    expect(defaultAgent(["claude-code", "grok-build"], "claude-code")).toBe("claude-code");
    expect(defaultAgent(["claude-code", "grok-build"], "opencode")).toBe("grok-build");
    expect(defaultAgent(["claude-code", "opencode"], null)).toBe("opencode");
    expect(defaultAgent([], null)).toBeUndefined();
  });
});

// The user, 2026-11-22: one agent order (Settings → Agents, default opencode, Grok Build, Codex, Claude Code) replaces
// the order fixed in code: it decides handoff targets, routing, and an ion's chats when the project names none.
describe("the agent order", () => {
  it("the agent order decides handoff targets and routing", () => {
    const order = agentOrder(["codex", "nope", "opencode"]);
    expect(order).toEqual(["codex", "opencode", "grok-build", "claude-code"]);
    expect(agentOrder([])).toEqual(["opencode", "grok-build", "codex", "claude-code"]);
    expect(byPreference(["claude-code", "opencode", "codex"], order)).toEqual([
      "codex",
      "opencode",
      "claude-code",
    ]);
    expect(defaultAgent(["claude-code", "opencode", "codex"], null, order)).toBe("codex");
    expect(defaultAgent(["claude-code", "opencode"], "claude-code", order)).toBe("claude-code");
  });
});

// Plan 24 Task 5 (review, Minor 6): agents with no after-tool hook running for ion (none, or one it couldn't set up,
// such as Codex not trusting it) show plugins' after-tool hooks as not on them.
describe("agents without an after-tool hook", () => {
  it("lists the ones without one, by name", () => {
    process.env.ION_ALLOW_FAKE = "1";
    process.env.ION_DEBUG = "1";
    expect(agentsWithoutAfter()).toEqual(["Fake"]);
  });
});

// The user, 2026-11-29: every read of an agent made a new adapter, and so a new model list (a fresh Claude Code
// process each time ion asked). Each agent is made once.
describe("each agent made once", () => {
  it("gives the same model list every time", () => {
    for (const id of ["claude-code", "codex", "grok-build", "opencode"])
      expect(getHarness(id)!.adapter.capabilities).toBe(getHarness(id)!.adapter.capabilities);
    expect(getHarness("toString")).toBeNull();
  });
});
