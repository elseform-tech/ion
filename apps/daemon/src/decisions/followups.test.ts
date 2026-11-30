import { EV } from "@ion/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserError } from "../api/errors.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { FollowUps } from "./followups.js";

let store: EventStore;
beforeEach(() => {
  vi.useFakeTimers();
  store = new EventStore(openDb(":memory:"), allViews);
});
afterEach(() => vi.useRealTimers());

const msg = { harness: "fake", text: "You chose Bankers.", request: "", shown: "Bankers" };

// Real run on Claude, 2026-11-19: you answered while the asking run was still ending its turn. The answer waited
// for the run to end, but at that moment the run manager still counted the run, so sending it read "busy", and
// nothing tried again: the answer never reached the agent.
describe("FollowUps", () => {
  // Final review, 2026-11-23: the run your answer started ended on its agent's limit: ion handles that (asks, waits
  // or continues); the decision's outcome isn't "failed".
  it("a run that ended on its agent's limit isn't a failed outcome", async () => {
    const ended = vi.fn();
    const f = new FollowUps(store, async () => "r1", ended);
    f.started(await f.tryNow("c1", msg), "d1");
    const data = { code: "usage_limit", retryable: false, message: "Usage limit reached", limit: {} };
    store.append({ chatId: "c1", runId: "r1", origin: "adapter", type: EV.error, data });
    store.append({
      chatId: "c1",
      runId: "r1",
      origin: "daemon",
      type: EV.runFinished,
      data: { status: "failed" },
    });
    expect(ended).not.toHaveBeenCalled();
  });

  it("sends a waiting answer once the chat is free, even if it still reads busy as its run ends", async () => {
    let busy = 2;
    const start = vi.fn(async () => {
      if (busy-- > 0) throw new UserError("This chat is already running");
      return "r2";
    });
    const f = new FollowUps(store, start, () => {});
    expect(await f.tryNow("c1", msg)).toBe("busy");
    f.later("c1", msg);
    store.append({
      chatId: "c1",
      runId: "r1",
      origin: "daemon",
      type: EV.runFinished,
      data: { status: "done" },
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(start).toHaveBeenCalledTimes(3);
    expect(start).toHaveBeenLastCalledWith("c1", msg);
  });
  // Security review, 2026-11-19: a retry and a run's end must not both send the same answer.
  it("sends a waiting answer once, however many times the chat is drained at once", async () => {
    let release: (v: string) => void = () => {};
    const start = vi
      .fn()
      .mockRejectedValueOnce(new UserError("This chat is already running"))
      .mockImplementationOnce(() => new Promise<string>((r) => (release = r)))
      .mockResolvedValue("r3");
    const f = new FollowUps(store, start, () => {});
    expect(await f.tryNow("c1", msg)).toBe("busy");
    f.later("c1", msg);
    const end = (runId: string) =>
      store.append({ chatId: "c1", runId, origin: "daemon", type: EV.runFinished, data: { status: "done" } });
    end("r1");
    await vi.advanceTimersByTimeAsync(0);
    end("rX"); // another end arrives while the first send is still starting
    await vi.advanceTimersByTimeAsync(0);
    release("r2");
    await vi.advanceTimersByTimeAsync(2000);
    expect(start).toHaveBeenCalledTimes(2);
  });
  // Security review, 2026-11-19: an answer added while another is being sent doesn't make the first one go twice,
  // and is itself sent.
  it("sends each answer once when another is added while one is being sent", async () => {
    let release: (v: string) => void = () => {};
    const sent: string[] = [];
    const start = vi.fn((_c: string, m: { text: string }) => {
      sent.push(m.text);
      if (sent.length === 1) return Promise.reject(new UserError("This chat is already running"));
      if (sent.length === 2) return new Promise<string>((r) => (release = r));
      return Promise.resolve(`r${sent.length}`);
    });
    const f = new FollowUps(store, start, () => {});
    const a = { ...msg, text: "A" };
    const b = { ...msg, text: "B" };
    expect(await f.tryNow("c1", a)).toBe("busy");
    f.later("c1", a);
    store.append({
      chatId: "c1",
      runId: "r1",
      origin: "daemon",
      type: EV.runFinished,
      data: { status: "done" },
    });
    await vi.advanceTimersByTimeAsync(0);
    f.later("c1", b); // while A is being sent
    release("r2");
    await vi.advanceTimersByTimeAsync(0);
    store.append({
      chatId: "c1",
      runId: "r2",
      origin: "daemon",
      type: EV.runFinished,
      data: { status: "done" },
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent.filter((t) => t === "A")).toHaveLength(2); // the busy try, then the send
    expect(sent.filter((t) => t === "B").length).toBeGreaterThanOrEqual(1);
    expect(sent.at(-1)).toBe("B");
  });

  // The user, 2026-11-30: bounded retries with backoff and jitter. A chat that kept reading busy was tried again every
  // 250 ms, 20 times, in step with any other; now the waits grow from 50 ms with jitter, still 250 ms at most each and
  // 20 tries at most (5 s in all).
  it("tries a busy chat again with growing, jittered waits, 20 times at most", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      const at: number[] = [];
      const start = vi.fn(async () => {
        at.push(Date.now());
        throw new UserError("This chat is already running");
      });
      const f = new FollowUps(store, start, () => {});
      f.later("c1", msg);
      store.append({
        chatId: "c1",
        runId: "r1",
        origin: "daemon",
        type: EV.runFinished,
        data: { status: "done" },
      });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(start).toHaveBeenCalledTimes(21);
      const gaps = at.slice(1).map((t, i) => t - at[i]!);
      expect(gaps[0]).toBeLessThan(100);
      expect(gaps[1]!).toBeGreaterThan(gaps[0]!);
      expect(Math.max(...gaps)).toBeLessThanOrEqual(250);
      expect(at.at(-1)! - at[0]!).toBeLessThanOrEqual(5000);
    } finally {
      random.mockRestore();
    }
  });
});
