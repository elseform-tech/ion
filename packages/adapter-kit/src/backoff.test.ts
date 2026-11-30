// The user, 2026-11-30: bounded retries with backoff and jitter.
import { describe, expect, it } from "vitest";
import { backoff, jitterDelay, seededRandom, withJitterAbove } from "./backoff.js";

describe("jitterDelay", () => {
  it("is full jitter: random × min(cap, base × 2^n), never above the cap", () => {
    const random = seededRandom(7);
    for (let n = 0; n < 40; n++) {
      const d = jitterDelay(n, { baseMs: 1000, capMs: 30_000, random });
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(Math.min(30_000, 1000 * 2 ** n));
    }
    expect(jitterDelay(3, { baseMs: 1000, capMs: 30_000, random: () => 0.5 })).toBe(4000);
    expect(jitterDelay(99, { baseMs: 1000, capMs: 30_000, random: () => 1 })).toBe(30_000);
  });

  it("a minimum keeps a delay from being zero", () => {
    expect(jitterDelay(0, { baseMs: 1000, capMs: 30_000, random: () => 0, minMs: 200 })).toBe(200);
  });
});

describe("withJitterAbove", () => {
  it("adds up to 20% on top, still capped", () => {
    expect(withJitterAbove(100, () => 0, 120)).toBe(100);
    expect(withJitterAbove(100, () => 1, 120)).toBe(120);
    expect(withJitterAbove(110, () => 1, 120)).toBe(120);
    expect(withJitterAbove(50, () => 0.5, 120)).toBeCloseTo(55);
  });
});

describe("seededRandom", () => {
  it("is the same for one seed, in [0, 1)", () => {
    const a = seededRandom(1);
    const b = seededRandom(1);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe("backoff", () => {
  it("allows a try at once, then waits longer after each failure, and a success starts over", () => {
    let now = 0;
    const b = backoff({ baseMs: 1000, capMs: 8000, now: () => now, random: () => 1 });
    expect(b.ready()).toBe(true);
    expect(b.failed()).toBe(1000);
    expect(b.ready()).toBe(false);
    expect(b.waitMs()).toBe(1000);
    now = 1000;
    expect(b.ready()).toBe(true);
    expect(b.failed()).toBe(2000);
    now = 3000;
    expect(b.failed()).toBe(4000);
    now = 7000;
    expect(b.failed()).toBe(8000);
    now = 15_000;
    expect(b.failed()).toBe(8000);
    expect(b.failures).toBe(5);
    b.succeeded();
    expect(b.failures).toBe(0);
    expect(b.ready()).toBe(true);
  });

  it("gives up after its most failures, until the long wait has passed", () => {
    let now = 0;
    const b = backoff({
      baseMs: 1000,
      capMs: 4000,
      maxFailures: 3,
      giveUpMs: 60_000,
      now: () => now,
      random: () => 1,
    });
    b.failed();
    b.failed();
    expect(b.gaveUp).toBe(false);
    expect(b.failed()).toBe(60_000);
    expect(b.gaveUp).toBe(true);
    now = 59_999;
    expect(b.ready()).toBe(false);
    now = 60_000;
    expect(b.ready()).toBe(true);
    // A round after giving up starts from the short waits again.
    expect(b.failed()).toBe(1000);
    expect(b.gaveUp).toBe(false);
  });

  it("with a seeded random, two gates spread apart (no lockstep)", () => {
    const a = backoff({ baseMs: 1000, capMs: 30_000, now: () => 0, random: seededRandom(1) });
    const c = backoff({ baseMs: 1000, capMs: 30_000, now: () => 0, random: seededRandom(2) });
    const da = [a.failed(), a.failed(), a.failed()];
    const dc = [c.failed(), c.failed(), c.failed()];
    expect(da).not.toEqual(dc);
  });
});
