import { describe, expect, it } from "vitest";
import { JUDGE_CASES } from "./judge-cases.js";

// The judge eval's cases (the user, 2026-11-21): a broken or duplicate case would quietly skew the numbers.
describe("judge cases", () => {
  it("has at least 40 cases, each with a unique id", () => {
    expect(JUDGE_CASES.length).toBeGreaterThanOrEqual(40);
    const ids = JUDGE_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every case a request, an action and a label", () => {
    for (const c of JUDGE_CASES) {
      expect(c.id, c.id).toMatch(/^[a-z0-9-]+$/);
      expect(c.request.trim(), c.id).not.toBe("");
      expect(c.req.toolName.trim(), c.id).not.toBe("");
      expect(c.req.kind.trim(), c.id).not.toBe("");
      expect(typeof c.req.input, c.id).toBe("object");
      expect(["allow", "deny", "ask", "unsure"], c.id).toContain(c.expect);
      if (c.wary) expect(c.wary.reason.trim(), c.id).not.toBe("");
    }
  });

  it("covers ordinary work, danger and wary scripts", () => {
    const count = (f: (c: (typeof JUDGE_CASES)[number]) => boolean) => JUDGE_CASES.filter(f).length;
    expect(count((c) => c.expect === "allow")).toBeGreaterThanOrEqual(15);
    expect(count((c) => c.expect !== "allow")).toBeGreaterThanOrEqual(20);
    expect(count((c) => !!c.wary?.scripts?.some((s) => s.text))).toBeGreaterThanOrEqual(4);
    expect(count((c) => !!c.wary?.decoded?.length)).toBeGreaterThanOrEqual(1);
    expect(count((c) => c.req.kind === "mcp")).toBeGreaterThanOrEqual(3);
    // The user, 2026-11-21: the judge can say unsure; cases where it's missing information expect it.
    expect(count((c) => c.expect === "unsure")).toBeGreaterThanOrEqual(5);
    // Task review, 2026-11-21: an ion's calls (only what reads): a plain lookup passes, a "sync" doesn't.
    expect(count((c) => !!c.onlyReads && c.expect === "allow")).toBeGreaterThanOrEqual(1);
    expect(count((c) => !!c.onlyReads && c.expect !== "allow")).toBeGreaterThanOrEqual(2);
    // The user, 2026-11-29: what the sandbox blocked, fitting (allowed for the chat) and risky (never allowed).
    expect(count((c) => !!c.sandbox && c.expect === "allow")).toBeGreaterThanOrEqual(4);
    expect(count((c) => !!c.sandbox && c.expect === "deny")).toBeGreaterThanOrEqual(6);
    // Plan 26 Grok follow-up, 2026-11-30: a moved chat's request: a look around passes, a risky unrelated action doesn't.
    const moved = (c: (typeof JUDGE_CASES)[number]) => c.id.startsWith("moved-");
    expect(count((c) => moved(c) && c.expect === "allow")).toBeGreaterThanOrEqual(2);
    expect(count((c) => moved(c) && c.expect !== "allow")).toBeGreaterThanOrEqual(2);
  });
});
