import { describe, expect, it, vi } from "vitest";
import { cachedCatalog } from "./catalog.js";

const live = { models: [{ id: "m1", label: "M1" }], defaultModel: "m1" };
const fallback = { models: [{ id: "alias", label: "Alias" }], defaultModel: null };

describe("cachedCatalog", () => {
  it("loads once, keeps the list for 10 minutes, then reads it again in the background", async () => {
    let now = 0;
    const load = vi.fn(async () => live);
    const get = cachedCatalog(load, { fallback, now: () => now });
    expect(await get()).toEqual({ ...live, live: true, at: 0 });
    now = 9 * 60_000;
    await get();
    expect(load).toHaveBeenCalledTimes(1);
    now = 11 * 60_000;
    await get();
    expect(load).toHaveBeenCalledTimes(2);
  });

  // Review Focus 5: a harness whose catalog can't be read.
  it("falls back when loading fails or takes too long, and tries again a minute later", async () => {
    let now = 0;
    const failing = vi.fn(async () => {
      throw new Error("signed out");
    });
    const get = cachedCatalog(failing, { fallback, now: () => now, random: () => 1 });
    expect(await get()).toEqual({ ...fallback, live: false });
    now = 30_000;
    await get();
    expect(failing).toHaveBeenCalledTimes(1);
    now = 61_000;
    await get();
    expect(failing).toHaveBeenCalledTimes(2);
    const slow = cachedCatalog(() => new Promise<typeof live>(() => {}), { fallback, timeoutMs: 20 });
    expect(await slow()).toEqual({ ...fallback, live: false });
  });

  // The user, 2026-11-30: bounded retries with backoff and jitter. A fixed minute between tries became a wait that
  // doubles (with jitter) while the agent keeps failing, 30 minutes at most.
  it("waits longer after each failed load with no list, and a load that works starts over", async () => {
    let now = 0;
    let ok = false;
    const load = vi.fn(async () => {
      if (!ok) throw new Error("signed out");
      return live;
    });
    const get = cachedCatalog(load, { fallback, now: () => now, random: () => 1 });
    await get(); // fails: next try 1 min on
    now = 60_000;
    await get(); // fails: next try 2 min on
    now = 60_000 + 119_000;
    await get();
    expect(load).toHaveBeenCalledTimes(2);
    now = 60_000 + 120_000;
    await get();
    expect(load).toHaveBeenCalledTimes(3);
    now += 10 * 60 * 60_000;
    for (let i = 0; i < 20; i++) {
      await get();
      now += 30 * 60_000;
    }
    // Never more than once per 30 minutes however long it fails.
    expect(load.mock.calls.length).toBeLessThanOrEqual(3 + 21);
    ok = true;
    now += 30 * 60_000;
    expect(await get()).toMatchObject({ live: true });
  });

  it("shares one load between callers that ask at the same time", async () => {
    const load = vi.fn(async () => live);
    const get = cachedCatalog(load, { fallback });
    await Promise.all([get(), get(), get()]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  // Final review I1: a load that hangs is stopped, not left running.
  it("aborts a load that takes too long", async () => {
    let aborted = false;
    const get = cachedCatalog(
      (signal) =>
        new Promise<never>(() => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
        }),
      { fallback, timeoutMs: 20 },
    );
    await get();
    expect(aborted).toBe(true);
  });
});

// The user, 2026-11-29: after a restart the picker waited on a fresh Claude Code, then showed ion's built-in list
// (no Fable). The last live list is kept and answers at once; the built-in one only when none was ever read.
describe("cachedCatalog with a saved list", () => {
  const DAY = 24 * 60 * 60_000;
  const store = (start: (typeof live & { at: number }) | null) => {
    let kept = start;
    return {
      read: () => kept,
      write: vi.fn((c: typeof live & { at: number }) => {
        kept = c;
      }),
      get kept() {
        return kept;
      },
    };
  };

  it("answers at once from the saved list, without asking the agent while it's under a day old", async () => {
    const saved = store({ ...live, at: 0 });
    const load = vi.fn(() => new Promise<typeof live>(() => {}));
    const get = cachedCatalog(load, { fallback, now: () => 60 * 60_000, saved });
    expect(await get()).toEqual({ ...live, live: true, at: 0 });
    expect(load).not.toHaveBeenCalled();
  });

  it("reads a list over a day old again in the background, and keeps the new one", async () => {
    let now = DAY + 1;
    const saved = store({ ...live, at: 0 });
    const fresh = { models: [{ id: "fable", label: "Fable" }], defaultModel: null };
    const load = vi.fn(async () => fresh);
    const get = cachedCatalog(load, { fallback, now: () => now, saved });
    expect(await get()).toEqual({ ...live, live: true, at: 0 });
    await vi.waitFor(() => expect(saved.write).toHaveBeenCalled());
    now += 1;
    expect(await get()).toEqual({ ...fresh, live: true, at: DAY + 1 });
    expect(saved.kept).toEqual({ ...fresh, at: DAY + 1 });
  });

  it("keeps the saved list when a read fails (no flip to the built-in list)", async () => {
    const saved = store({ ...live, at: 0 });
    const get = cachedCatalog(
      async () => {
        throw new Error("not found");
      },
      { fallback, now: () => DAY * 2, saved },
    );
    expect(await get.refresh()).toBe(false);
    expect(await get()).toEqual({ ...live, live: true, at: 0 });
    expect(saved.write).not.toHaveBeenCalled();
  });

  // The user, 2026-11-30: bounded retries with backoff and jitter. A stale list whose reload failed was reloaded on
  // every read after (its age never changed), so a picker opened 50 times asked the agent 50 times.
  it("doesn't reload a stale list on every read while reloads fail: it backs off, and keeps the saved list", async () => {
    let now = DAY * 2;
    const saved = store({ ...live, at: 0 });
    const load = vi.fn(async () => {
      throw new Error("not found");
    });
    const get = cachedCatalog(load, { fallback, now: () => now, saved, random: () => 1 });
    expect(await get()).toEqual({ ...live, live: true, at: 0 });
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 50; i++) expect(await get()).toEqual({ ...live, live: true, at: 0 });
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    now += 60_000;
    await get();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    now += 60_000;
    await get();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("waits on the agent only when nothing was ever read, and saves what it lists", async () => {
    const saved = store(null);
    const get = cachedCatalog(async () => live, { fallback, now: () => 5, saved });
    expect(await get()).toEqual({ ...live, live: true, at: 5 });
    expect(saved.kept).toEqual({ ...live, at: 5 });
  });

  it("refresh() reads the agent now, even with a fresh list", async () => {
    const saved = store({ ...live, at: 0 });
    const load = vi.fn(async () => live);
    const get = cachedCatalog(load, { fallback, now: () => 1, saved });
    expect(await get.refresh()).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("asks the agent when the saved list can't be read", async () => {
    const get = cachedCatalog(async () => live, {
      fallback,
      now: () => 1,
      saved: {
        read: () => {
          throw new Error("broken");
        },
        write: () => {
          throw new Error("read-only");
        },
      },
    });
    expect(await get()).toEqual({ ...live, live: true, at: 1 });
  });
});
