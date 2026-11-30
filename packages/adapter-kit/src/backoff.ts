/**
 * Bounded retries with exponential backoff and jitter (the user, 2026-11-30: every retry, restart or reconnect after a
 * failure is bounded and waits longer each time, by a random amount, so nothing spins or moves in lockstep).
 */

export type Random = () => number;
export type JitterOpts = { baseMs: number; capMs: number; random?: Random; minMs?: number };

/** Full jitter: random × min(cap, base × 2^n) (n: failures so far, from 0); never under `minMs`. */
export function jitterDelay(n: number, o: JitterOpts): number {
  const ceiling = Math.min(o.capMs, o.baseMs * 2 ** Math.max(0, n));
  return Math.max(o.minMs ?? 0, (o.random ?? Math.random)() * ceiling);
}

/** A delay someone named (a retry-after), with up to 20% added at random so many waiters don't wake together; capped. */
export function withJitterAbove(value: number, random: Random, cap: number): number {
  return Math.min(cap, value * (1 + 0.2 * random()));
}

/** A small seeded random in [0, 1) (mulberry32), for tests that check delays. */
export function seededRandom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type BackoffOpts = JitterOpts & {
  /** Failures in a row before giving up for a while (`giveUpMs`); none: never gives up, waits at most `capMs`. */
  maxFailures?: number;
  /** How long a give-up lasts (a little less at random); after it, a new round from the short waits. */
  giveUpMs?: number;
  now?: () => number;
};

/** When the next try is allowed, after how many failures in a row. */
export type Backoff = {
  /** A try may go now. */
  ready(): boolean;
  /** How long until a try may go (0: now). */
  waitMs(): number;
  /** A try failed: the wait before the next one (ms), recorded. */
  failed(): number;
  /** A try worked: back to no wait. */
  succeeded(): void;
  readonly failures: number;
  /** The last failure was the last of a round: the wait is the long one. */
  readonly gaveUp: boolean;
};

/** An attempts and next-allowed-at gate, for whatever retries after failing. */
export function backoff(o: BackoffOpts): Backoff {
  const now = o.now ?? Date.now;
  const random = o.random ?? Math.random;
  let failures = 0;
  let until = 0;
  let gaveUp = false;
  return {
    ready: () => now() >= until,
    waitMs: () => Math.max(0, until - now()),
    failed() {
      if (gaveUp) failures = 0;
      failures++;
      gaveUp = o.maxFailures !== undefined && failures >= o.maxFailures;
      const wait =
        gaveUp && o.giveUpMs !== undefined
          ? o.giveUpMs * (0.8 + 0.2 * random())
          : jitterDelay(failures - 1, { ...o, random });
      until = now() + wait;
      return wait;
    },
    succeeded() {
      failures = 0;
      until = 0;
      gaveUp = false;
    },
    get failures() {
      return failures;
    },
    get gaveUp() {
      return gaveUp;
    },
  };
}
