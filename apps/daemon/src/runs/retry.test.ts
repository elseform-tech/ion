import { seededRandom as seeded } from "@ion/adapter-kit";
import { describe, expect, it } from "vitest";
import { backoffDelay, MAX_TRIES, nextEffort, retryPlan } from "./retry.js";

describe("backoffDelay", () => {
  it("stays within random(0, min(120, 2 × 2^attempt)) over 1,000 seeded draws", () => {
    const random = seeded(42);
    for (let i = 0; i < 1000; i++) {
      const attempt = 1 + (i % 8);
      const d = backoffDelay(attempt, random);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(Math.min(120, 2 * 2 ** attempt));
    }
  });

  it("uses the error's retry-after when there is one", () => {
    expect(backoffDelay(1, () => 0, 30)).toBe(30);
  });

  // The user, 2026-11-30: bounded retries with backoff and jitter. A harness's retry-after was used exactly, so every
  // chat it told "30 s" tried again at the same moment: now up to 20% more at random, still capped at 120 s.
  it("adds up to 20% at random on top of a retry-after, still capped", () => {
    expect(backoffDelay(1, () => 1, 30)).toBeCloseTo(36);
    expect(backoffDelay(1, () => 0.5, 30)).toBeCloseTo(33);
    expect(backoffDelay(1, () => 1, 110)).toBe(120);
    const random = seeded(9);
    const draws = Array.from({ length: 20 }, () => backoffDelay(1, random, 30));
    expect(new Set(draws).size).toBeGreaterThan(1);
    for (const d of draws) expect(d).toBeGreaterThanOrEqual(30);
  });

  // User, 2026-12-09: the ordinary backoff cap retried before the provider's recovery window.
  it("honors a retry-after beyond the ordinary backoff cap and ignores invalid values", () => {
    expect(backoffDelay(1, () => 0, 3600)).toBe(3600);
    expect(backoffDelay(1, () => 0.5, 3600)).toBeCloseTo(3960);
    expect(backoffDelay(1, () => 0.5, -5)).toBe(0);
    expect(backoffDelay(1, () => 0.5, Number.POSITIVE_INFINITY)).toBe(2);
    expect(backoffDelay(1, () => 0.5, Number.NaN)).toBe(2);
  });
});

describe("nextEffort", () => {
  it("steps up one level and never above max", () => {
    expect(nextEffort("low")).toBe("medium");
    expect(nextEffort("medium")).toBe("high");
    expect(nextEffort("high")).toBe("max");
    expect(nextEffort("max")).toBeNull();
  });
});

describe("retryPlan", () => {
  const transient = { code: "rate_limit", retryable: true, message: "Slow down" };
  const real = { code: "agent", retryable: false, message: "Couldn't do it" };

  it("retries a transient failure until the last of 4 tries", () => {
    expect(retryPlan({ tries: 1, effortRetried: false, effort: null }, transient, () => 0)).toMatchObject({
      attempt: 1,
      delayS: 0,
      effort: null,
    });
    expect(
      retryPlan({ tries: MAX_TRIES, effortRetried: false, effort: null }, transient, () => 0),
    ).toBeNull();
    expect(MAX_TRIES).toBe(4);
  });

  // Node's timers fire immediately on overflow, so this retry must stop instead.
  it("does not schedule a retry when the provider wait exceeds the timer range", () => {
    const state = { tries: 1, effortRetried: false, effort: null };
    expect(retryPlan(state, { ...transient, retryAfterS: 3_000_000 }, () => 0.5)).toBeNull();
  });

  it("retries a real failure once, one effort level higher", () => {
    expect(retryPlan({ tries: 1, effortRetried: false, effort: "high" }, real, () => 0)).toMatchObject({
      effort: "max",
      delayS: 0,
    });
    expect(retryPlan({ tries: 2, effortRetried: true, effort: "max" }, real, () => 0)).toBeNull();
    expect(retryPlan({ tries: 1, effortRetried: false, effort: "max" }, real, () => 0)).toBeNull();
  });

  it("doesn't retry account or usage-limit failures at a higher effort; it wouldn't help", () => {
    for (const code of [
      "usage_limit",
      "billing_error",
      "authentication_failed",
      "model_not_found",
      "error_max_budget_usd",
      "error_max_turns",
    ])
      expect(
        retryPlan(
          { tries: 1, effortRetried: false, effort: "low" },
          { code, retryable: false, message: "x" },
          () => 0,
        ),
      ).toBeNull();
  });

  it("doesn't retry a run that ended without an error", () => {
    expect(retryPlan({ tries: 1, effortRetried: false, effort: null }, null, () => 0)).toBeNull();
  });
});

// The user, 2026-11-21: an agent at its limit isn't retried in place (not a backoff, nor more effort): ion marks it
// limited (30 min when it says no reset) and its next run after that is the one retry. Never a loop of retries.
describe("no reset → limited for 30 min, then one retry", () => {
  const state = { tries: 1, effortRetried: false, effort: null };
  it("a limit failure is never retried in place", () => {
    const limit = { code: "quota", retryable: false, message: "Usage limit reached", limit: {} };
    expect(retryPlan(state, limit, () => 0.5)).toBeNull();
    // Even one an agent called transient: a limit is a limit.
    expect(retryPlan(state, { ...limit, code: "rate_limit", retryable: true }, () => 0.5)).toBeNull();
  });
});
