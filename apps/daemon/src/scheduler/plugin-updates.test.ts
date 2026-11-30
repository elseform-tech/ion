import { describe, expect, it, vi } from "vitest";
import { lookOnce } from "./plugin-updates.js";

// Plan 24 Task 6 (the user, 2026-11-28): plugin updates are looked for on a quiet night, once, never during the day,
// and only found: nothing is updated.

const quiet = () => ({ on: true, from: "22:00", to: "08:00" });
const at = (h: number) => () => new Date(2026, 10, 29, h, 30);
const long = () => new Date(2026, 10, 28, 12, 0);

describe("the nightly plugin update check", () => {
  it("runs once on a quiet night, not in the day, not with nothing installed", () => {
    const check = vi.fn(async () => {});
    const state = {};
    expect(lookOnce({ check, quiet, lastEvent: long, any: () => true, now: at(14) }, state)).toBe(false);
    expect(lookOnce({ check, quiet, lastEvent: long, any: () => false, now: at(2) }, state)).toBe(false);
    expect(lookOnce({ check, quiet, lastEvent: long, any: () => true, now: at(2) }, state)).toBe(true);
    expect(lookOnce({ check, quiet, lastEvent: long, any: () => true, now: at(3) }, state)).toBe(false);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("waits while something is happening in ion", () => {
    const check = vi.fn(async () => {});
    const busy = () => new Date(2026, 10, 29, 2, 20);
    expect(lookOnce({ check, quiet, lastEvent: busy, any: () => true, now: at(2) }, {})).toBe(false);
  });
});

// Plan 26 ion evals, 2026-11-30: a server stopped in the same process (each eval case starts and stops one) left its
// half-hourly look running; it read the closed database and threw "The database connection is not open", failing the
// eval run. Once its store is closed it stops looking.
describe("the half-hourly look after ion's store closed", () => {
  it("stops instead of throwing", async () => {
    vi.useFakeTimers();
    try {
      const { startPluginUpdates } = await import("./plugin-updates.js");
      const read = vi.fn(() => {
        throw new TypeError("The database connection is not open");
      });
      const store = { read } as never;
      const plugins = { dir: "/nowhere", checkUpdates: async () => undefined } as never;
      startPluginUpdates(plugins, store, "/nowhere/config.toml");
      expect(() => vi.advanceTimersByTime(30 * 60_000)).not.toThrow();
      vi.advanceTimersByTime(60 * 60_000);
      expect(read.mock.calls.length).toBeLessThanOrEqual(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
