import { afterEach, expect, it, vi } from "vitest";
import { LiveUsage } from "./live-usage.js";

afterEach(() => vi.useRealTimers());

it("skips busy agents, serializes reads, and backs off without blocking refresh", async () => {
  vi.useFakeTimers();
  let busy = true;
  const seen: string[] = [];
  const usage = new LiveUsage({
    agents: () => ["a", "b"],
    busy: (id) => id === "a" && busy,
    connected: () => true,
    read: async (id) => {
      seen.push(id);
      return id === "b" ? null : { windows: [] };
    },
    keep: () => {},
  });
  const stop = usage.start();
  try {
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual(["b"]);
    busy = false;
    usage.refresh("a");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(seen).toEqual(["b", "a"]);
    usage.refresh("b");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(seen).toEqual(["b", "a"]);
  } finally {
    stop();
  }
});
