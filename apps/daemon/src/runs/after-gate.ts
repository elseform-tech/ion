import { type CallKey, GateAllows } from "../gate/queue.js";

/** How long after ion's gate allowed a call its after-tool report counts. */
const RAN_MS = 10 * 60_000;
/** How many after-tool reports count per run each minute. */
const PER_MINUTE = 60;

/**
 * Calls ion's gate allowed, per run, so an after-tool report runs plugins' hooks only for a call that really went
 * through the gate in this run, once each, and at most 60 a minute per run (Task 5 review, Minor 3: any call posted
 * to the endpoint ran them, as often as asked).
 */
export class AfterGate {
  private readonly ran: GateAllows;
  private readonly recent = new Map<string, number[]>();
  private readonly skipped = new Set<string>();

  constructor(private readonly now: () => number = Date.now) {
    this.ran = new GateAllows(now, RAN_MS);
  }

  /** ion's gate allowed this call in this run. */
  allowed(runId: string, key: CallKey): void {
    this.ran.add(runId, key);
  }

  /** Whether this report counts: a call allowed in this run (used up), within the run's rate. */
  counts(runId: string, key: CallKey): boolean {
    const t = this.now();
    const last = (this.recent.get(runId) ?? []).filter((x) => t - x < 60_000);
    this.recent.set(runId, last);
    if (last.length >= PER_MINUTE || !this.ran.take(runId, key)) return false;
    last.push(t);
    return true;
  }

  /** Whether a run's "result too big" note is said now: once per run (scan, 2026-11-28). */
  skippedOnce(runId: string): boolean {
    if (this.skipped.has(runId)) return false;
    this.skipped.add(runId);
    return true;
  }

  drop(runId: string): void {
    this.skipped.delete(runId);
    this.ran.drop(runId);
    this.recent.delete(runId);
  }
}
