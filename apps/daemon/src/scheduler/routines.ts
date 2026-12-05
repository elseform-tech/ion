import {
  DEFAULT_PROJECT,
  loadUserConfig,
  type RoutineEntry,
  saveUserConfig,
  type UserConfig,
  updateRoutine,
} from "@ion/config";
import { EV, nextRun, oneTimeOf, routineTriggerOf } from "@ion/schema";
import { UserError } from "../api/errors.js";
import type { Db, EventStore } from "../store/index.js";
import { routinesView } from "../views/routines.js";
import { EventRoutines } from "./event-routines.js";
import { deliverReminders } from "./requested-reminders.js";
import { deliverReports } from "./scheduled-reports.js";

/** How often ion looks for a routine that's due. */
const TICK_MS = 60_000;

/** Starts a routine's thread, as its ion does: the thread, or why it couldn't. */
export type StartThread = (
  projectId: string,
  r: RoutineEntry,
  by: "schedule" | "event" | "you",
) => Promise<{ chatId: string } | { why: string }>;

type Ran = {
  projectId: string;
  routineId: string;
  name: string;
  due: string | null;
  by: "schedule" | "you";
  chatId?: string;
  why?: string;
  skipped?: true;
  sourceEventId?: string;
};

const keyOf = (projectId: string, routineId: string) => `${projectId}/${routineId}`;

/** Coalesce missed recurring slots into the most recent one. */
function latestSlot(when: string, first: Date, now: Date): Date {
  let slot = first;
  for (let next = nextRun(when, slot); next <= now; next = nextRun(when, slot)) slot = next;
  return slot;
}

/**
 * Runs each project's routines when they're due, as a thread its ion starts. A slot runs at most once (each one ran
 * is a `routine.ran`, so a restart knows); the slots missed while ion was stopped run once, as the latest. A routine
 * that's off, or every routine while paused, lets its slots pass; turned on again, it waits for its next one.
 */
export class Routines {
  /** Per routine: no slot at or before this time runs (it was off, paused, or just changed). */
  private readonly held = new Map<string, number>();
  /** A routine that never ran waits for its first slot after ion started. */
  private readonly bootedAt = Date.now();
  private readonly events: EventRoutines;
  private ticking = false;
  private reporting = false;
  private stopped = false;

  constructor(
    private readonly d: {
      store: EventStore;
      db: Db;
      configFile: string;
      start: StartThread;
      report?: (owner: string, text: string) => Promise<{ why?: string }>;
    },
  ) {
    this.events = new EventRoutines(d);
  }

  /** Looks now (a run missed while ion was stopped goes now), then every minute. Returns stop. */
  start(): () => void {
    const timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
    return () => {
      this.stopped = true;
      clearInterval(timer);
    };
  }

  /** After you add, change or turn on a routine (no `routineId`: every one, after pause all): no catching up. */
  hold(projectId?: string, routineId?: string): void {
    const now = Date.now();
    for (const p of this.projects())
      for (const r of p.routines ?? [])
        if ((!projectId || p.id === projectId) && (!routineId || r.id === routineId))
          this.holdSlot(p.id, r, now);
  }

  async tick(): Promise<void> {
    if (this.stopped) return;
    const now = new Date();
    const { config, error } = loadUserConfig(this.d.configFile);
    if (error) return;
    this.remind(config, now);
    await Promise.all([this.tickWork(config, now), this.tickReports()]);
  }

  private async tickWork(config: UserConfig, now: Date): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const p of config.projects.filter((x) => x.id !== DEFAULT_PROJECT))
        for (const r of p.routines ?? []) await this.due(p.id, r, now);
    } finally {
      this.ticking = false;
    }
  }

  private async tickReports(): Promise<void> {
    const report = this.d.report;
    if (!report || this.reporting) return;
    this.reporting = true;
    try {
      await deliverReports({ ...this.d, report }, () => !this.stopped);
    } catch (error) {
      console.warn("ion couldn't deliver a scheduled report:", error);
    } finally {
      this.reporting = false;
    }
  }

  private remind(config: UserConfig, now: Date): void {
    try {
      const updated = deliverReminders(this.d.store, config, now);
      if (updated !== config) saveUserConfig(this.d.configFile, updated);
    } catch (e) {
      console.warn("ion couldn't deliver a scheduled reminder:", e);
    }
  }

  /** Runs a routine now, whatever its schedule (which stays): its thread. */
  async run(projectId: string, routineId: string): Promise<{ chatId: string }> {
    const r = this.projects()
      .find((p) => p.id === projectId)
      ?.routines?.find((x) => x.id === routineId);
    if (!r) throw new UserError(`Unknown routine: ${routineId}`);
    const t = await this.started(projectId, r, "you");
    this.record({ projectId, routineId, name: r.name, due: null, by: "you", ...t });
    if ("why" in t) throw new UserError(t.why);
    return t;
  }

  /** When it runs next (after the one you skipped); null while it's off or everything is paused. */
  next(r: RoutineEntry): Date | null {
    if (!r.on || this.paused() || routineTriggerOf(r.when)) return null;
    const now = new Date();
    const once = oneTimeOf(r.when);
    if (once) return once > now && r.skip !== once.toISOString() ? once : null;
    const n = nextRun(r.when, now);
    return r.skip === n.toISOString() ? nextRun(r.when, n) : n;
  }

  paused(): boolean {
    return loadUserConfig(this.d.configFile).config.routines?.paused === true;
  }

  private projects() {
    return loadUserConfig(this.d.configFile).config.projects.filter((p) => p.id !== DEFAULT_PROJECT);
  }

  /** Runs the routine if a slot came since it last ran (or was held): once, for the latest of them. */
  private async due(projectId: string, r: RoutineEntry, now: Date): Promise<void> {
    if (routineTriggerOf(r.when)) return this.dueEvent(projectId, r, now);
    const key = keyOf(projectId, r.id);
    const last = routinesView.lastDue(this.d.db, projectId, r.id);
    const held = this.held.get(key) ?? 0;
    const once = oneTimeOf(r.when);
    // An unspent one-time slot can also be caught up on startup.
    const firstBoot = once ? 0 : this.bootedAt;
    const from = Math.max(last ? Date.parse(last) : firstBoot, held);
    const first = once ?? nextRun(r.when, new Date(from));
    if (first > now || first.getTime() <= from) return;
    const current = this.currentRoutine(projectId, r);
    if (!current) return;
    if (!current.routine.on || current.paused)
      return this.holdSlot(projectId, current.routine, now.getTime());
    const slot = once ?? latestSlot(r.when, first, now);
    const ran = {
      projectId,
      routineId: r.id,
      name: current.routine.name,
      due: slot.toISOString(),
      by: "schedule" as const,
    };
    const skip = current.routine.skip ? Date.parse(current.routine.skip) : Number.NaN;
    if (skip >= first.getTime() && skip <= slot.getTime()) {
      this.record({ ...ran, skipped: true });
      return this.spendSkip(projectId, r.id);
    }
    this.record({ ...ran, ...(await this.started(projectId, current.routine, "schedule")) });
  }

  private async dueEvent(projectId: string, r: RoutineEntry, now: Date): Promise<void> {
    const current = this.currentRoutine(projectId, r);
    if (!current) return;
    const { routine, paused } = current;
    const key = { projectId, routine };
    if (!routine.on || paused) return this.events.hold(key);
    const sourceEventId = this.events.claim(key, now);
    if (!sourceEventId) return;
    this.record({
      projectId,
      routineId: routine.id,
      name: routine.name,
      due: null,
      by: "schedule",
      sourceEventId,
      ...(await this.started(projectId, routine, "event")),
    });
  }

  private currentRoutine(projectId: string, snapshot: RoutineEntry) {
    const { config, error } = loadUserConfig(this.d.configFile);
    if (error) return null;
    const project = config.projects.find((p) => p.id === projectId);
    const routine = project?.routines?.find((r) => r.id === snapshot.id && r.when === snapshot.when);
    return routine ? { routine, paused: config.routines?.paused === true } : null;
  }

  private holdSlot(projectId: string, r: RoutineEntry, now: number): void {
    if (routineTriggerOf(r.when)) return this.events.hold({ projectId, routine: r });
    this.held.set(keyOf(projectId, r.id), now);
    const once = oneTimeOf(r.when);
    if (!once || once.getTime() > now) return;
    const due = once.toISOString();
    if (routinesView.lastDue(this.d.db, projectId, r.id) === due) return;
    this.record({ projectId, routineId: r.id, name: r.name, due, by: "schedule", skipped: true });
  }

  private async started(projectId: string, r: RoutineEntry, by: Parameters<StartThread>[2]) {
    try {
      return await this.d.start(projectId, r, by);
    } catch (e) {
      return { why: e instanceof UserError ? e.message : "Couldn't start it" };
    }
  }

  /** The skip is used up: it leaves your config. */
  private spendSkip(projectId: string, routineId: string): void {
    const { config, error } = loadUserConfig(this.d.configFile);
    if (error) return;
    saveUserConfig(this.d.configFile, updateRoutine(config, projectId, routineId, { skip: null }));
  }

  private record(data: Ran): void {
    this.d.store.append({ chatId: null, runId: null, origin: "daemon", type: EV.routineRan, data });
  }
}
