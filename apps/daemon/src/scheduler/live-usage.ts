import { withJitterAbove } from "@ion/adapter-kit";
import type { UsageReading } from "@ion/schema";

const MINUTE = 60_000;
const TICK = 15_000;
const TIMEOUT = 8_000;
type Deps = {
  agents(): string[];
  busy(agent: string): boolean;
  connected(): boolean;
  read(agent: string, signal: AbortSignal): Promise<UsageReading | null>;
  keep(agent: string, reading: UsageReading): void;
};
type ReadState = { at: number; failures: number; retryAt: number };

/** A single lane for account reads. Readers never run on the request path or hold a chat open. */
export class LiveUsage {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private active: { agent: string; abort: AbortController } | undefined;
  private stopped = true;
  private readonly reads = new Map<string, ReadState>();

  constructor(private readonly d: Deps) {}

  start(): () => void {
    this.stopped = false;
    this.schedule(0);
    return () => {
      this.stopped = true;
      clearTimeout(this.timer);
      this.active?.abort.abort();
    };
  }

  refresh(agent?: string, minAge = 1): void {
    for (const [id, state] of this.reads) {
      if ((!agent || id === agent) && !state.failures && Date.now() - state.at >= minAge * MINUTE)
        this.reads.delete(id);
    }
    if (!this.active && !this.stopped) this.schedule(0);
  }

  cancel(agent: string): void {
    if (this.active?.agent === agent) this.active.abort.abort();
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), delay);
    this.timer.unref?.();
  }

  private due(agent: string, now: number): boolean {
    const state = this.reads.get(agent);
    const activeMinutes = agent === "grok-build" ? 10 : 5;
    const minutes = this.d.connected() ? activeMinutes : 30;
    return (
      !this.d.busy(agent) && (!state || now >= (state.failures ? state.retryAt : state.at + minutes * MINUTE))
    );
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.active) return;
    const agent = this.d.agents().find((id) => this.due(id, Date.now()));
    if (agent) await this.read(agent);
    if (!this.stopped) this.schedule(agent ? 2_000 : TICK);
  }

  private async read(agent: string): Promise<void> {
    const abort = new AbortController();
    this.active = { agent, abort };
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(TIMEOUT)]);
    let result: UsageReading | null = null;
    try {
      result = await Promise.race([
        this.d.read(agent, signal),
        new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true })),
      ]);
      if (result && !signal.aborted && !this.d.busy(agent)) this.d.keep(agent, result);
    } catch {
      result = null;
    } finally {
      this.active = undefined;
    }
    if (abort.signal.aborted) return;
    const at = Date.now();
    const failures = result && !signal.aborted ? 0 : (this.reads.get(agent)?.failures ?? 0) + 1;
    this.reads.set(agent, {
      at,
      failures,
      retryAt: at + withJitterAbove(failures * 10 * MINUTE, Math.random, 30 * MINUTE),
    });
  }
}
