import type { HarnessInfo } from "@ion/schema";
import { describe, expect, it, vi } from "vitest";
import { HarnessInfos } from "./harness-infos.js";

const info = (id: string, n: number): HarnessInfo => ({
  id,
  label: `${id} ${n}`,
  installed: true,
  signedIn: true,
  models: [],
  defaultModel: null,
});

const settle = () => new Promise((r) => setTimeout(r, 2));

// The user, 2026-11-18: the model picker waited on every agent's CLI (Claude's model list is slow).
describe("HarnessInfos", () => {
  // PR #119: long live evals could finish while an expired provider's background probe was still running.
  it("can wait for an in-flight provider read without starting another one", async () => {
    const done = Promise.withResolvers<HarnessInfo>();
    const load = vi.fn(() => done.promise);
    const infos = new HarnessInfos(["a"], load);
    infos.cached();
    let finished = false;
    const drain = infos.waitForPending().then(() => {
      finished = true;
    });
    await settle();
    expect(finished).toBe(false);
    done.resolve(info("a", 1));
    await drain;
    expect(load).toHaveBeenCalledOnce();
  });
  it("answers from what it knows at once, and reads again in the background once it's old", async () => {
    let now = 0;
    let n = 0;
    const load = vi.fn(async (id: string) => info(id, ++n));
    const infos = new HarnessInfos(["a"], load, { maxAgeMs: 60_000, now: () => now });
    expect((await infos.list())[0]!.label).toBe("a 1");
    expect((await infos.list())[0]!.label).toBe("a 1");
    expect(load).toHaveBeenCalledTimes(1);
    now = 61_000;
    expect((await infos.list())[0]!.label).toBe("a 1"); // still at once; a new read starts
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect((await infos.list())[0]!.label).toBe("a 2");
  });

  // The user, 2026-11-21: `ion status` shows each agent's usage line, and never waits on an agent's CLI for it.
  it("says what it knows now without waiting, and starts a first read", async () => {
    const load = vi.fn(async (id: string) => info(id, 1));
    const infos = new HarnessInfos(["a"], load);
    expect(infos.cached()).toEqual([]);
    await vi.waitFor(() => expect(infos.cached().map((h) => h.id)).toEqual(["a"]));
    expect(load).toHaveBeenCalledTimes(1);
  });

  // Review, 2026-11-22: the first `ion status` after a daemon start had no agent lines (nothing read yet). It waits for
  // the first reads, a few seconds at most.
  it("waits a little for the first reads, never longer", async () => {
    const quick = new HarnessInfos(["a"], async (id) => {
      await new Promise((r) => setTimeout(r, 50));
      return info(id, 1);
    });
    expect((await quick.settled(2000)).map((h) => h.id)).toEqual(["a"]);
    const stuck = new HarnessInfos(["b"], () => new Promise<HarnessInfo>(() => {}));
    const t0 = Date.now();
    expect(await stuck.settled(100)).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(1000);
    // Only a fresh start waits: once its few seconds are over, every later ask answers at once (pnpm check,
    // 2026-11-22: each `ion status` waited again on a slow agent).
    const t1 = Date.now();
    expect(await stuck.settled(100)).toEqual([]);
    expect(Date.now() - t1).toBeLessThan(150);
  });

  it("doesn't wait on a slow agent once it knows it", async () => {
    let slow: (v: HarnessInfo) => void = () => {};
    const load = vi.fn((id: string) =>
      id === "b" && load.mock.calls.length > 2
        ? new Promise<HarnessInfo>((r) => (slow = r))
        : Promise.resolve(info(id, 1)),
    );
    let now = 0;
    const infos = new HarnessInfos(["a", "b"], load, { maxAgeMs: 10, now: () => now });
    await infos.list();
    now = 100;
    const list = await infos.list();
    expect(list.map((x) => x.id)).toEqual(["a", "b"]);
    slow(info("b", 2));
  });
  // The user, 2026-11-18: Claude's models still showed late. The warm-up's first read wasn't kept, so the first
  // list started a second, slow read of its own.
  it("lets the first list wait on the warm-up's read, not start another", async () => {
    let done: (h: HarnessInfo) => void = () => {};
    const load = vi.fn(() => new Promise<HarnessInfo>((r) => (done = r)));
    const infos = new HarnessInfos(["claude"], load);
    infos.warm();
    const listed = infos.list();
    done(info("claude", 1));
    expect((await listed)[0]!.label).toBe("claude 1");
    expect(load).toHaveBeenCalledTimes(1);
  });

  // Plan 22 Task 2 live check, 2026-11-28: a message on the fake agent just after ion started waited 8 s for every
  // other agent's first read (opencode's was slow). One agent waits only on its own.
  it("answers one agent without waiting on the others' first reads", async () => {
    const infos = new HarnessInfos(["fake", "slow"], (id) =>
      id === "slow" ? new Promise<HarnessInfo>(() => {}) : Promise.resolve(info(id, 1)),
    );
    infos.warm();
    const t0 = Date.now();
    expect((await infos.one("fake"))?.id).toBe("fake");
    expect(Date.now() - t0).toBeLessThan(500);
  });

  // Task 2 review (minors, 2026-11-28): after a sign-in or start failure, the old "ready" answer held until the re-read
  // landed (a second message started and failed again), and each failing chat started its own re-read.
  it("doesn't trust an agent while it's read again after a failure, and reads it once", async () => {
    let done: (h: HarnessInfo) => void = () => {};
    let n = 0;
    const load = vi.fn((id: string) =>
      ++n === 1 ? Promise.resolve(info(id, 1)) : new Promise<HarnessInfo>((r) => (done = r)),
    );
    const infos = new HarnessInfos(["a"], load);
    expect((await infos.known("a"))?.label).toBe("a 1");
    infos.recheck("a");
    infos.recheck("a");
    expect(await infos.known("a")).toBeUndefined();
    expect((await infos.one("a"))?.label).toBe("a 1"); // others still see the last answer
    expect(load).toHaveBeenCalledTimes(2);
    done(info("a", 2));
    await vi.waitFor(async () => expect((await infos.known("a"))?.label).toBe("a 2"));
  });

  // Task 2 re-review (2026-11-28): a re-read that never ends left the agent doubted for good. It gives up after 20 s,
  // keeping the last answer.
  it("a re-read that hangs gives up after 20 s and keeps the last answer", async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const infos = new HarnessInfos(["a"], (id) =>
        ++n === 1 ? Promise.resolve(info(id, 1)) : new Promise<HarnessInfo>(() => {}),
      );
      expect((await infos.known("a"))?.label).toBe("a 1");
      infos.recheck("a");
      expect(await infos.known("a")).toBeUndefined();
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await infos.known("a"))?.label).toBe("a 1");
    } finally {
      vi.useRealTimers();
    }
  });

  // The controller's end-to-end check, 2026-11-23: the limit question came ~5 s after the run failed (the agents
  // offered waited on opencode's slow first sign-in check), so `ion needs` was empty meanwhile. What's known answers
  // at once; a first read still going is waited on briefly, never longer.
  it("answers soon with what it knows, not waiting on a slow first read", async () => {
    const infos = new HarnessInfos(["a", "slow"], (id) =>
      id === "slow" ? new Promise<HarnessInfo>(() => {}) : Promise.resolve(info(id, 1)),
    );
    infos.warm();
    const t0 = Date.now();
    expect((await infos.soon(100)).map((h) => h.id)).toEqual(["a"]);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  // The user, 2026-11-30: bounded retries with backoff and jitter. A failed first read was tried again on every ask
  // (each one runs the agent's CLI), and later failures every 5 minutes for good.
  it("backs off after failed reads, first or later, and says what it knew meanwhile", async () => {
    let now = 0;
    let fail = true;
    const load = vi.fn(async (id: string) => {
      if (fail) throw new Error("no");
      return info(id, load.mock.calls.length);
    });
    const infos = new HarnessInfos(["a"], load, { maxAgeMs: 60_000, now: () => now, random: () => 1 });
    expect(infos.cached()).toEqual([]);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 20; i++) {
      expect(infos.cached()).toEqual([]);
      await settle();
    }
    expect(load).toHaveBeenCalledTimes(1);
    now = 30_000; // the first wait: 30 s
    infos.cached();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    now = 59_000; // the second: 60 s from 30 s on
    await settle();
    infos.cached();
    expect(load).toHaveBeenCalledTimes(2);
    fail = false;
    now = 90_000;
    infos.cached();
    await vi.waitFor(() => expect(infos.cached().map((h) => h.id)).toEqual(["a"]));
    // Old again, and failing: the last answer stays, read again only as the waits allow.
    fail = true;
    now += 61_000;
    infos.cached();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(4));
    for (let i = 0; i < 20; i++) {
      expect(infos.cached()[0]!.label).toBe("a 3");
      await settle();
    }
    expect(load).toHaveBeenCalledTimes(4);
  });
});
