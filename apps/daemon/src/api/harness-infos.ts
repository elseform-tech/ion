import { type Backoff, backoff, type Random } from "@ion/adapter-kit";
import type { HarnessInfo } from "@ion/schema";

type Entry = { info: HarnessInfo; at: number; reading?: Promise<void> };

/**
 * How long ion's first asks wait on the first reads at most (only just after ion starts). Live, 2026-11-23: opencode's
 * first check took over 5 s while every agent was checked at once; 8 s covers it.
 */
const FIRST_WAIT_MS = 8000;

/** How long a re-read is waited on at most (Task 2 re-review: one that hung left an agent doubted for good). */
const REFRESH_MS = 20_000;

/** After a failed read: 30 s, doubling with jitter while reads keep failing, 30 minutes at most. */
const RETRY_MS = 30_000;
const RETRY_CAP_MS = 30 * 60_000;

/**
 * What each agent is (installed, signed in, its models), kept: asking an agent's CLI takes seconds (opencode's
 * sign-in check, Claude's model list). Every ask answers from what's known at once; one read longer ago than
 * `maxAgeMs` is read again in the background, and the next ask has the new answer. Only a fresh start waits, a few
 * seconds at most, for the first reads (Plan 22 Task 2: nothing waits on a CLI check after that). A read that fails,
 * first or later, isn't tried again on every ask: 30 s on, doubling with jitter to 30 minutes at most, meanwhile the
 * last answer (or none) (the user, 2026-11-30: bounded retries with backoff and jitter).
 */
export class HarnessInfos {
  private readonly answers = new Map<string, Entry>();
  private readonly pending = new Set<Promise<HarnessInfo>>();
  /** First reads still going (nothing known yet), so a list waits on them instead of starting its own. */
  private readonly first = new Map<string, Promise<void>>();
  /** When each of those began: a limit waits on one from then, not from ion's start (Plan 26 Grok follow-up). */
  private readonly firstAt = new Map<string, number>();
  /** Each agent's reads in the order they began, and the latest one kept: an older read never undoes a newer one. */
  private readonly began = new Map<string, number>();
  private readonly kept = new Map<string, number>();
  /** Agents read again after a run on them failed (sign-in, start): not trusted until that read lands. */
  private readonly doubted = new Map<string, Promise<void>>();
  /** When the first reads began (the warm-up, or the first ask that waits on them). */
  private since: number | undefined;
  /** Each agent's waits after failed reads. */
  private readonly waits = new Map<string, Backoff>();

  constructor(
    private readonly ids: (() => string[]) | string[],
    private readonly load: (id: string) => Promise<HarnessInfo>,
    private readonly o: { maxAgeMs: number; firstWaitMs?: number; now?: () => number; random?: Random } = {
      maxAgeMs: 5 * 60_000,
    },
  ) {}

  private wait(id: string): Backoff {
    let w = this.waits.get(id);
    if (!w) {
      w = backoff({
        baseMs: RETRY_MS,
        capMs: RETRY_CAP_MS,
        minMs: 1000,
        now: () => this.now(),
        ...(this.o.random ? { random: this.o.random } : {}),
      });
      this.waits.set(id, w);
    }
    return w;
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private idList(): string[] {
    return typeof this.ids === "function" ? this.ids() : this.ids;
  }

  /** Waits for active probes before their isolated environment is torn down. */
  async waitForPending(): Promise<void> {
    await Promise.allSettled([...this.pending]);
  }

  private probe(id: string): Promise<HarnessInfo> {
    const read = this.load(id);
    this.pending.add(read);
    const forget = () => this.pending.delete(read);
    void read.then(forget, forget);
    return read;
  }

  /** What's known, waiting for the first reads only just after ion starts (FIRST_WAIT_MS at most). */
  async list(): Promise<HarnessInfo[]> {
    return this.settled(this.o.firstWaitMs ?? FIRST_WAIT_MS);
  }

  /** What's known now, without waiting for a first read (one read long ago is read again in the background). */
  cached(): HarnessInfo[] {
    const ids = this.idList();
    for (const id of ids) {
      const e = this.answers.get(id);
      const due = !e || (this.now() - e.at > this.o.maxAgeMs && !e.reading);
      if (due && this.wait(id).ready()) void this.read(id);
    }
    return ids.map((id) => this.answers.get(id)?.info).filter((i): i is HarnessInfo => !!i);
  }

  /**
   * What's known once the first reads are done, waiting `maxMs` at most (a fresh daemon's first `ion status` has its
   * agents' lines; one slow agent can't hold it longer).
   */
  async settled(maxMs: number): Promise<HarnessInfo[]> {
    const now = this.cached();
    const waiting = this.firstReads(maxMs, this.idList());
    if (!waiting) return now;
    await waiting;
    return this.cached();
  }

  /**
   * Waits for these agents' first reads still going, only in a fresh start's window (`maxMs` from its opening); null
   * when there's nothing to wait for.
   */
  private firstReads(maxMs: number, ids: string[]): Promise<void> | null {
    // Only a fresh start waits: the window opens at the first ask (or the warm-up) and closes `maxMs` later.
    this.since ??= this.now();
    const left = this.since + maxMs - this.now();
    const going = ids.flatMap((id) => this.first.get(id) ?? []);
    if (left <= 0 || !going.length) return null;
    return bounded(Promise.allSettled(going), left);
  }

  /**
   * What's known, waiting `maxMs` at most for first reads, and only just after ion starts (ion's limit question can't
   * wait on a slow agent's sign-in check: the controller's end-to-end check, 2026-11-23; nor on any check later on:
   * Plan 22 Task 2).
   */
  soon(maxMs: number): Promise<HarnessInfo[]> {
    return this.settled(maxMs);
  }

  /**
   * What's known, and each agent ion knows nothing of yet checked now: its first read (started now unless a failed
   * read's wait says not yet) waited on until `maxMs` after it began, whenever that was. Plan 26 Grok follow-up,
   * 2026-11-30: a limit 8.3 s after ion's start skipped opencode, whose first check took 9.6 s. A known agent, or one
   * whose check began longer ago than that (it hangs), answers at once.
   */
  async checked(maxMs: number): Promise<HarnessInfo[]> {
    const now = this.cached();
    const waits = this.idList().flatMap((id) => {
      const going = this.answers.has(id) ? undefined : this.first.get(id);
      const left = (this.firstAt.get(id) ?? -Infinity) + maxMs - this.now();
      return going && left > 0 ? [bounded(going, left)] : [];
    });
    if (!waits.length) return now;
    await Promise.all(waits);
    return this.cached();
  }

  /**
   * One agent, as ion knows it, or undefined. Nothing known yet: it waits on that agent's own first read still going,
   * at any time but FIRST_WAIT_MS at most, so a caller doesn't ask its CLI a second time (Plan 22 Task 2 review: a
   * message 15 s after start started a second opencode check while the first was still going).
   */
  async one(id: string): Promise<HarnessInfo | undefined> {
    if (!this.idList().includes(id)) return undefined;
    this.cached();
    const going = this.answers.has(id) ? undefined : this.first.get(id);
    if (going) await bounded(going, this.o.firstWaitMs ?? FIRST_WAIT_MS);
    return this.answers.get(id)?.info;
  }

  /**
   * Reads one agent again now and waits for it (it just signed in or out: the user, 2026-11-23); a read still going
   * from before can't bring the old answer back.
   */
  async refresh(id: string): Promise<void> {
    const n = this.next(id);
    const read = this.probe(id).then(
      (info) => this.keep(id, n, info),
      () => {},
    );
    // One that hangs gives up waiting, keeping the last answer (an answer that comes later is still kept).
    await bounded(read, REFRESH_MS);
  }

  /**
   * A run on this agent failed to start or wasn't signed in: it's read again in the background, once however many
   * runs fail meanwhile, and isn't trusted until then (Task 2 review: a second message trusted the old answer).
   */
  recheck(id: string): void {
    if (this.doubted.has(id)) return;
    this.doubted.set(
      id,
      this.refresh(id).finally(() => this.doubted.delete(id)),
    );
  }

  /** One agent, as `one` gives it, but nothing while it's read again after a failure (a message asks its CLI). */
  async known(id: string): Promise<HarnessInfo | undefined> {
    const info = await this.one(id);
    return this.doubted.has(id) ? undefined : info;
  }

  private next(id: string): number {
    const n = (this.began.get(id) ?? 0) + 1;
    this.began.set(id, n);
    return n;
  }

  /** Keeps a read's answer unless a newer read's is kept already. */
  private keep(id: string, n: number, info: HarnessInfo): void {
    this.wait(id).succeeded();
    if (n < (this.kept.get(id) ?? 0)) return;
    this.kept.set(id, n);
    this.answers.set(id, { info, at: this.now() });
  }

  /** Reads every agent now, so the first list is quick (at the daemon's start). */
  warm(): void {
    this.since ??= this.now();
    for (const id of this.idList()) void this.read(id);
  }

  private read(id: string): Promise<void> {
    const e = this.answers.get(id);
    if (e?.reading) return e.reading;
    const going = this.first.get(id);
    if (!e && going) return going;
    const n = this.next(id);
    const reading = this.probe(id).then(
      (info) => this.keep(id, n, info),
      () => {
        // The last answer stays, as old as it was: the wait decides when it's read again.
        this.wait(id).failed();
        if (e) this.answers.set(id, { info: e.info, at: e.at });
      },
    );
    if (e) e.reading = reading;
    else {
      this.firstAt.set(id, this.now());
      this.first.set(
        id,
        reading.finally(() => {
          this.first.delete(id);
          this.firstAt.delete(id);
        }),
      );
    }
    return reading;
  }
}

/** Waits for `p` (settled either way), `maxMs` at most. */
async function bounded(p: Promise<unknown>, maxMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((r) => {
    timer = setTimeout(r, maxMs);
  });
  await Promise.race([
    p.then(
      () => {},
      () => {},
    ),
    late,
  ]);
  clearTimeout(timer);
}
