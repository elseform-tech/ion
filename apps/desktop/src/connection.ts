import type { IonClient } from "@ion/client/browser";

export type DaemonInfo = { port: number; token: string };
export type ConnState = "connecting" | "starting" | "down" | "up";

type Deps = {
  /** Where the daemon is now (it changes when ion restarts), or null when it isn't running. */
  info: () => Promise<DaemonInfo | null>;
  connect: (info: DaemonInfo) => Promise<IonClient>;
  /** The first wait before trying again (2 s); it doubles with jitter up to `capMs` (30 s). */
  retryMs?: number;
  capMs?: number;
  /** The jitter (tests: fixed). */
  random?: () => number;
  /**
   * Starts ion when it isn't running (the app: Plan 21), once; false when it can't. Absent (a browser): never.
   */
  start?: () => Promise<boolean>;
  /** How long a start may take before the app says ion isn't running after all. */
  startMs?: number;
};

/**
 * The app's link to the daemon. While ion isn't running it's "down" (its screen says so, with Retry) and tries again,
 * re-reading where the daemon is each time: after 2 s, the wait doubling with jitter up to 30 s (the user,
 * 2026-11-30: bounded retries with backoff and jitter), back to 2 s once it's up. When the connection closes (ion
 * stopped or restarted) it goes down and starts again.
 */
export class IonConnection {
  state: ConnState = "connecting";
  client: IonClient | null = null;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private pending = false;
  private manualRetry = false;
  /** When ion was started from here (once), while it may still be starting. */
  private startedAt: number | null = null;
  private triedStart = false;
  /** Tries that failed in a row (the wait doubles with each). */
  private failures = 0;

  constructor(private readonly d: Deps) {}

  /** ion isn't running: start it once, where the app can; "starting" until it's up or its time is out. */
  private notRunning(): ConnState {
    if (this.d.start && !this.triedStart) {
      this.triedStart = true;
      this.startedAt = Date.now();
      void this.d.start().then(
        (ok) => {
          if (!ok) this.startedAt = null;
        },
        () => {
          this.startedAt = null;
        },
      );
    }
    const going = this.startedAt !== null && Date.now() - this.startedAt < (this.d.startMs ?? 20_000);
    return going ? "starting" : "down";
  }

  start(): void {
    this.stopped = false;
    void this.attempt();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.client?.close();
  }

  /** Try again immediately without reloading the window or abandoning the open chat. */
  retryNow = (): void => {
    if (this.stopped || this.state !== "down") return;
    this.manualRetry = true;
    this.triedStart = false;
    this.startedAt = null;
    this.failures = 0;
    clearTimeout(this.timer);
    void this.attempt();
  };

  /** For React's useSyncExternalStore. */
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(state: ConnState, client: IonClient | null): void {
    if (this.state === state && this.client === client) return;
    this.state = state;
    this.client = client;
    for (const fn of this.listeners) fn();
  }

  private async attempt(): Promise<void> {
    if (this.stopped || this.pending) return;
    this.pending = true;
    try {
      const info = await this.d.info();
      if (!info) throw new Error("ion isn't running");
      if (this.stopped) return;
      if (this.state === "starting" || this.manualRetry) this.set("connecting", null);
      const client = await this.d.connect(info);
      if (this.stopped) return client.close();
      client.onClose(() => {
        if (this.stopped || this.client !== client) return;
        this.set("down", null);
        this.retry();
      });
      this.failures = 0;
      this.set("up", client);
    } catch {
      if (!this.stopped) {
        this.set(this.notRunning(), null);
        this.retry();
      }
    } finally {
      this.pending = false;
      this.manualRetry = false;
    }
  }

  private retry(): void {
    if (this.stopped) return;
    clearTimeout(this.timer);
    if (this.state === "starting" && this.d.retryMs === undefined) {
      this.timer = setTimeout(() => void this.attempt(), 100);
      return;
    }
    // Full jitter: random × min(cap, base × 2^n); half the base at least, so it never spins.
    const base = this.d.retryMs ?? 2000;
    const ceiling = Math.min(this.d.capMs ?? 30_000, base * 2 ** Math.min(30, this.failures++));
    const wait = Math.max(base / 2, (this.d.random ?? Math.random)() * ceiling);
    this.timer = setTimeout(() => void this.attempt(), wait);
  }
}
