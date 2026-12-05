import type { IonClient } from "@ion/client/browser";
import { describe, expect, it, vi } from "vitest";
import { IonConnection } from "./connection.js";

/** A client whose close the test triggers. */
function fakeClient() {
  const closers: (() => void)[] = [];
  const client = {
    call: vi.fn(),
    subscribe: vi.fn(),
    close: () => closers.forEach((f) => f()),
    onClose: (f: () => void) => void closers.push(f),
  } as unknown as IonClient;
  return client;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("IonConnection", () => {
  it("is down while ion isn't running, then up once it is", async () => {
    let info: { port: number; token: string } | null = null;
    const connect = vi.fn(async () => fakeClient());
    const c = new IonConnection({ info: async () => info, connect, retryMs: 5 });
    c.start();
    await tick();
    expect(c.state).toBe("down");
    info = { port: 4100, token: "t" };
    await vi.waitFor(() => expect(c.state).toBe("up"));
    expect(connect).toHaveBeenCalledWith({ port: 4100, token: "t" });
    c.stop();
  });

  // Review Focus 1: the daemon restarts with a new port and token while the app is open.
  it("goes down when the connection closes and reconnects to the new daemon", async () => {
    let info = { port: 4100, token: "a" };
    const clients: IonClient[] = [];
    const connect = vi.fn(async () => {
      const k = fakeClient();
      clients.push(k);
      return k;
    });
    const c = new IonConnection({ info: async () => info, connect, retryMs: 5 });
    const states: string[] = [];
    c.subscribe(() => states.push(c.state));
    c.start();
    await vi.waitFor(() => expect(c.state).toBe("up"));
    info = { port: 4200, token: "b" };
    clients[0]!.close();
    expect(c.state).toBe("down");
    await vi.waitFor(() => expect(c.state).toBe("up"));
    expect(connect).toHaveBeenLastCalledWith({ port: 4200, token: "b" });
    expect(c.client).toBe(clients[1]);
    expect(states).toContain("down");
    c.stop();
  });

  // Plan 21 audit, 2026-11-23: the app opened on "ion isn't running. Start it with: ion daemon start", a terminal
  // command a beginner doesn't know. The app starts ion itself where it can (once), and says so while it waits.
  // December 5 CI: a fixed startup delay let retries back off past the assertion's deadline.
  it("starts ion itself once when it isn't running, and says Starting while it waits", async () => {
    vi.useFakeTimers();
    let info: { port: number; token: string } | null = null;
    const start = vi.fn(async () => true);
    const c = new IonConnection({
      info: async () => info,
      connect: async () => fakeClient(),
      start,
      retryMs: 5,
    });
    try {
      c.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(c.state).toBe("starting");
      info = { port: 4100, token: "t" };
      await vi.advanceTimersByTimeAsync(5);
      expect(c.state).toBe("up");
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      c.stop();
      vi.useRealTimers();
    }
  });

  it("is down, with the command, when ion couldn't be started", async () => {
    const c = new IonConnection({
      info: async () => null,
      connect: async () => fakeClient(),
      start: async () => false,
      retryMs: 5,
    });
    c.start();
    await vi.waitFor(() => expect(c.state).toBe("down"));
    await tick();
    expect(c.state).toBe("down");
    c.stop();
  });

  it("retries a failed launch in place and shows connecting only once there is a daemon", async () => {
    let info: { port: number; token: string } | null = null;
    const client = fakeClient();
    let resolveClient: (client: IonClient) => void = () => {};
    const pending = new Promise<IonClient>((resolve) => {
      resolveClient = resolve;
    });
    const start = vi.fn(async () => false);
    start.mockImplementationOnce(async () => false);
    start.mockImplementationOnce(async () => {
      info = { port: 4100, token: "t" };
      return true;
    });
    const c = new IonConnection({
      info: async () => info,
      connect: () => pending,
      start,
      retryMs: 200,
    });
    const states: string[] = [];
    c.subscribe(() => states.push(c.state));
    c.start();
    try {
      await vi.waitFor(() => expect(c.state).toBe("down"));
      states.length = 0;
      c.retryNow();
      await vi.waitFor(() => expect(c.state).toBe("connecting"));
      expect(start).toHaveBeenCalledTimes(2);
      expect(states).toEqual(["starting", "connecting"]);
      expect(c.client).toBeNull();
      resolveClient(client);
      await vi.waitFor(() => expect(c.state).toBe("up"));
      expect(c.client).toBe(client);
    } finally {
      c.stop();
    }
  });

  // The user, 2026-11-30: bounded retries with backoff and jitter. The app tried ion again every 2 s for good; now the
  // wait doubles with jitter (2 s up to 30 s) while ion is down, and starts over once it's up.
  it("waits longer between tries while ion is down, 30 s at most, and starts over once it's up", async () => {
    vi.useFakeTimers();
    try {
      let info: { port: number; token: string } | null = null;
      const asked: number[] = [];
      const c = new IonConnection({
        info: async () => {
          asked.push(Date.now());
          return info;
        },
        connect: async () => fakeClient(),
        random: () => 1,
      });
      c.start();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      const gaps = asked.slice(1).map((t, i) => t - asked[i]!);
      expect(gaps.slice(0, 5)).toEqual([2000, 4000, 8000, 16_000, 30_000]);
      expect(Math.max(...gaps)).toBe(30_000);
      expect(c.state).toBe("down");
      info = { port: 4100, token: "t" };
      await vi.advanceTimersByTimeAsync(30_000);
      expect(c.state).toBe("up");
      // Closed: the first try again is the short one.
      const n = asked.length;
      c.client!.close();
      await vi.advanceTimersByTimeAsync(2000);
      expect(asked).toHaveLength(n + 1);
      c.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
