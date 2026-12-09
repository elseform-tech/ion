import { existsSync } from "node:fs";
import { join } from "node:path";
import { type EffortLevel, EV, type IonEvent } from "@ion/schema";
import { wrapData } from "../context/index.js";
import { cleanWhy } from "../ions/fallback.js";
import type { Db, EventStore } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { needsView } from "../views/needs.js";
import { agentLabel } from "../adapters/registry.js";
import { chatBrief, type FileStat } from "./brief.js";
import { endedOnLimit } from "./limit-end.js";
import { movedRequest } from "./moved-request.js";
import { backoffDelay } from "./retry.js";

/**
 * Recovery for chats ions start (Plan 26 Task 3g, 2026-11-30; the user: "if there are problem with one worker thread,
 * how it recover"). The evals showed a crash retried on the same broken agent and left, a hang nobody noticed, a
 * signed-out agent started anyway, and a "done" with the work undone. Now a worker chat whose run fails (not on its
 * limit: limit-handoff.ts has that), stops making progress, or says it's done when a file its task asked for isn't
 * there, goes on the next ready agent it hasn't tried, with ion's brief of the chat, and says so in one line; at most
 * MAX_RECOVERIES times, and never in your own chats. With no agent left, the chat says so and its ion reports.
 */

/** How many times one task goes on another agent before ion gives up and reports. */
export const MAX_RECOVERIES = 2;
/** And how many times one chat may in a day, whatever resets a task (commit security review, 2026-11-30). */
export const MAX_PER_DAY = 4;
const DAY_MS = 86_400_000;
/** The longest reason passed to the next agent. */
const WHY_CHARS = 300;
/** A worker chat's run with no event for this long has stopped making progress (ION_STALL_S: seconds). */
const STALL_MS = 15 * 60_000;
/** A run ion stops for making no progress says so in its error (its code). */
const STALLED = "stalled";
/** Ends that aren't the agent's failing: ion stopping or restarting, a hook refusing the message. */
const NOT_THE_AGENT = new Set(["daemon_stopped", "daemon_restarted", "hook_blocked", "usage_limit"]);
const SIGNED_OUT = new Set(["auth", "authentication_failed"]);

type D = Record<string, unknown>;
const dataOf = (e: IonEvent) => e.data as D;

/** A message of yours: not ion's handoff brief, nor a plugin's follow-up (commit security review, 2026-11-30). */
const yours = (e: IonEvent) => e.type === EV.messageSent && dataOf(e).handoff !== true && !dataOf(e).plugin;

/** Since the task's last message of yours (or the chat's start). */
function sinceTask(events: IonEvent[]): IonEvent[] {
  const i = events.findLastIndex(yours);
  return i < 0 ? events : events.slice(i);
}

/** Recovered too often: for this task, or in the chat in a day (nothing resets the second). */
function tooMany(events: IonEvent[], now: number): boolean {
  const recovered = (x: IonEvent) => x.type === EV.chatHandoff && dataOf(x).kind === "recovered";
  if (sinceTask(events).filter(recovered).length >= MAX_RECOVERIES) return true;
  return events.filter((x) => recovered(x) && now - Date.parse(x.ts) < DAY_MS).length >= MAX_PER_DAY;
}

/** The files the task asks to be created ("Create the file notes/status.md …"), as named. */
export function filesAsked(text: string): string[] {
  const verb = /\b(?:create|write)\s+(?:(?:the|a|an|new|file)\s+)*`?([\w./-]+\.\w{1,8})/gi;
  return [...text.matchAll(verb)].map((m) => m[1]!).filter((f) => /^[\w-]/.test(f));
}

/** The files the task asked for that its worktree doesn't have. */
function missing(db: Db, chatId: string, task: string): string[] {
  const wt = chatsView.worktree(db, chatId);
  if (!wt) return [];
  return filesAsked(task).filter((f) => !f.startsWith("/") && !f.includes("..") && !existsSync(join(wt, f)));
}

type Seen = { store: Pick<EventStore, "read">; db: Db; label: (h: string) => string };
/** request: what the run that ended was given as your request (Auto's judge's), while ion still had it. */
type End = { chatId: string; runId: string; status: string; request?: string | null };

/** Why a run that failed or was stopped goes on, from its errors; null when it isn't the agent's doing. */
function brokeWhy(name: string, errors: D[], status: string): string | null {
  if (errors.some((x) => x.limit || NOT_THE_AGENT.has(String(x.code)))) return null;
  if (status === "interrupted")
    return errors.some((x) => x.code === STALLED) ? `${name} made no progress, so ion stopped it` : null;
  const last = errors.at(-1);
  if (last && SIGNED_OUT.has(String(last.code))) return `${name} isn't signed in`;
  return last?.message ? `${name} failed: ${cleanWhy(String(last.message))}` : `${name} failed`;
}

const textOf = (e: IonEvent | undefined) => String((e?.data as D | undefined)?.text ?? "");
const harnessOf = (e: IonEvent | undefined) => String((e?.data as D | undefined)?.harness ?? "");

type ModelPick = { harness: string; model: string; effort?: EffortLevel };
type RecoveryPick = {
  harness: string;
  model?: string;
  modelLabel?: string;
  effort?: EffortLevel;
  reason?: string;
};

function rejectedModel(run: IonEvent[]): ModelPick | null {
  const queued = run.find((e) => e.type === EV.runQueued);
  if (!queued) return null;
  const { harness, model, effort, reason } = dataOf(queued);
  if (!reason || typeof model !== "string" || typeof harness !== "string") return null;
  if (
    run.some((e) => e.type === EV.toolStarted || e.type === EV.fileChanged || e.type === EV.messageCompleted)
  )
    return null;
  return { harness, model, ...(effort ? { effort: effort as EffortLevel } : {}) };
}

const isModelError = (e: IonEvent) => e.type === EV.error && dataOf(e).code === "model_not_found";

/**
 * Why ion takes this run's end up again on another agent, in one line, or null (your chat, a limit, you stopped it,
 * ion stopped, done as asked, or tried enough already). `label`: an agent's name.
 */
function recoveryReason(d: Seen, e: End): string | null {
  const chat = chatsView.list(d.db).find((c) => c.chatId === e.chatId);
  if (chat?.by !== "ion" || chat.archived) return null;
  const all = d.store.read({ chatId: e.chatId });
  if (tooMany(all, Date.now())) return null;
  const events = sinceTask(all);
  const run = events.filter((x) => x.runId === e.runId);
  if (e.status === "failed" && run.some(isModelError)) {
    const pick = rejectedModel(run);
    if (!pick || events.some((x) => x.type === EV.chatHandoff && dataOf(x).modelRetry)) return null;
    return `${d.label(pick.harness)} no longer offers the selected model`;
  }
  // A message of yours since this run: it's your task now, not one to take up again.
  if (!run.some((x) => x.type === EV.runStarted)) return null;
  const name = d.label(harnessOf(run.find((x) => x.type === EV.runStarted)));
  if (e.status === "failed" || e.status === "interrupted")
    return brokeWhy(name, run.filter((x) => x.type === EV.error).map(dataOf), e.status);
  if (e.status !== "done") return null;
  const gone = missing(d.db, e.chatId, textOf(events.find((x) => x.type === EV.messageSent)));
  return gone.length ? `${name} said it was done, but ${gone.join(", ")} isn't there` : null;
}

/** Whether a thread's run end is taken up by ion (its limit, or broken): the run that goes on reports, not this one. */
export const goesOn = (d: Omit<Seen, "label">, e: End): boolean =>
  (e.status === "failed" && endedOnLimit(d.store, e.runId)) ||
  !!recoveryReason({ ...d, label: agentLabel }, e);

export type RecoverDeps = {
  store: EventStore;
  db: Db;
  label: (h: string) => string;
  /** The agents a chat may go on, ready now, in your order (never one you avoid). */
  ready: () => Promise<string[]>;
  /** Starts a run in the chat on this agent with ion's brief (hidden: the chat shows its line); its run id. */
  start: (
    a: { chatId: string; text: string } & Omit<RecoveryPick, "reason" | "modelLabel">,
    o: { request: string; reason?: string },
  ) => Promise<string>;
  rerouteModel?: (
    q: ModelPick & { projectId: string; text: string },
  ) => Promise<Omit<RecoveryPick, "effort"> | null>;
  /** The chat's worktree's changed files. */
  changed: (chatId: string) => Promise<FileStat[]>;
  /** Stops a run (a stall). */
  interrupt: (runId: string) => Promise<void>;
  /** What a live run was given as your request (the judge's), read as it ends. */
  requestOf?: (runId: string) => string | null;
  stallMs?: number;
  now?: () => number;
  /** Between recoveries: waits `s` seconds (tests: none); `random` for its jitter. */
  sleep?: (s: number) => Promise<void>;
  random?: () => number;
};

const sleepFor = (s: number) => new Promise<void>((r) => setTimeout(r, s * 1000).unref?.());

/** Takes worker chats' broken runs up again on the next agent, and stops a run that makes no progress. */
export class Recoveries {
  /** Worker chats' runs going, and when each last did anything. */
  private readonly seen = new Map<string, { chatId: string; at: number }>();
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly unlisten: () => void;
  private gaveUp: (chatId: string, status: string) => void = () => {};
  /** Chats about to go on another agent: your message, Stop or archiving it takes them out. */
  private readonly pending = new Set<string>();
  /** ion is stopping: no recovery goes on, and each waiting one wakes to find that out. */
  private stopping = false;
  private readonly wakes = new Set<() => void>();

  constructor(private readonly d: RecoverDeps) {
    this.unlisten = d.store.onAppend((e) => this.heard(e));
    const stall = this.stallMs();
    this.timer = setInterval(
      () => void this.check().catch(() => {}),
      Math.max(1000, Math.min(30_000, stall / 4)),
    );
    this.timer.unref?.();
  }

  /** Nothing to go on with: `fn` has the chat's ion report how it ended. */
  onGaveUp(fn: (chatId: string, status: string) => void): void {
    this.gaveUp = fn;
  }

  stop(): void {
    this.stopping = true;
    this.pending.clear();
    for (const wake of this.wakes) wake();
    this.unlisten();
    clearInterval(this.timer);
  }

  /** Waits `s` seconds, or until ion stops (as retry.ts's pause). */
  private wait(s: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const wake = () => {
        this.wakes.delete(wake);
        resolve();
      };
      this.wakes.add(wake);
      void (this.d.sleep ?? sleepFor)(s).then(wake);
    });
  }

  private stallMs(): number {
    const s = Number(process.env.ION_STALL_S);
    return this.d.stallMs ?? (s > 0 ? s * 1000 : STALL_MS);
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  /** You stopped the chat, archived it or wrote in it: ion takes nothing of it up again (as limit-handoff's cancel). */
  cancel(chatId: string): void {
    this.pending.delete(chatId);
    for (const [runId, r] of this.seen) if (r.chatId === chatId) this.seen.delete(runId);
  }

  private heard(e: IonEvent): void {
    if (e.chatId && (e.type === EV.chatArchived || yours(e))) this.cancel(e.chatId);
    if (!e.chatId || !e.runId) return;
    if (e.type === EV.runRetrying) {
      this.seen.delete(e.runId);
      return;
    }
    if (e.type === EV.runFinished) {
      this.seen.delete(e.runId);
      const status = String(dataOf(e).status);
      const why = recoveryReason(this.d, { chatId: e.chatId, runId: e.runId, status });
      if (!why) return;
      this.pending.add(e.chatId);
      const end = { chatId: e.chatId, runId: e.runId, status, request: this.d.requestOf?.(e.runId) };
      queueMicrotask(() => void this.goOn(end).catch(() => {}));
      return;
    }
    if (
      e.type === EV.runStarted &&
      !chatsView.list(this.d.db).some((c) => c.chatId === e.chatId && c.by === "ion")
    )
      return;
    if (e.type === EV.runStarted || this.seen.has(e.runId))
      this.seen.set(e.runId, { chatId: e.chatId, at: this.now() });
  }

  /**
   * Runs with nothing new for the stall time (and no question of theirs waiting on you) are stopped, saying why. ion's
   * sandbox question isn't the run's: it never waits on it (Plan 26 Grok recovery finding, 2026-11-30).
   */
  async check(): Promise<void> {
    const limit = this.now() - this.stallMs();
    const asking = new Set(
      needsView
        .open(this.d.db)
        .filter((n) => !n.sandbox)
        .map((n) => n.chatId),
    );
    for (const [runId, r] of [...this.seen]) {
      if (r.at > limit || asking.has(r.chatId)) continue;
      this.seen.delete(runId);
      const minutes = Math.round(this.stallMs() / 60_000);
      const message = `No progress for ${minutes || 1} minute${minutes === 1 ? "" : "s"}`;
      const data = { code: STALLED, retryable: false, message };
      this.d.store.append({ chatId: r.chatId, runId, origin: "daemon", type: EV.error, data });
      await this.d.interrupt(runId).catch(() => {});
    }
  }

  /** The chat goes on the next ready agent it hasn't run on for this task, or says why it can't. */
  private async goOn(end: End): Promise<void> {
    const { chatId } = end;
    if (!this.waiting(chatId)) return;
    // Bounded, with backoff (the user, 2026-11-30): full jitter, 2 s × 2^n capped at 120 s, n the task's recoveries.
    const n = sinceTask(this.d.store.read({ chatId })).filter((e) => dataOf(e).kind === "recovered").length;
    await this.wait(backoffDelay(n, this.d.random ?? Math.random));
    // Everything again after the wait (commit review, 2026-11-30): archived, stopped, your message, the caps, ion's.
    const why = this.waiting(chatId) ? recoveryReason(this.d, end) : null;
    if (!why) return void this.pending.delete(chatId);
    const o = { why, status: end.status };
    const events = this.d.store.read({ chatId });
    const task = sinceTask(events);
    const run = task.filter((e) => e.runId === end.runId);
    const rejected = run.some(isModelError) ? rejectedModel(run) : null;
    const target = await this.target(chatId, task, rejected).catch(() => null);
    if (!this.waiting(chatId)) return;
    if (!target) {
      this.pending.delete(chatId);
      this.line(chatId, {
        kind: "failed",
        text: `Couldn't go on: ${o.why}; ${rejected ? "no replacement model fits" : "no other agent is ready"}`.slice(
          0,
          200,
        ),
      });
      return this.gaveUp(chatId, o.status === "done" ? "failed" : o.status);
    }
    await this.continueOn(end, events, { ...target, modelRetry: !!rejected }, why);
  }

  private waiting(chatId: string): boolean {
    return !this.stopping && this.pending.has(chatId);
  }

  private async continueOn(
    end: End,
    events: IonEvent[],
    target: RecoveryPick & { modelRetry: boolean },
    why: string,
  ): Promise<void> {
    const { chatId } = end;
    const files = await this.d.changed(chatId).catch(() => []);
    // A user action while the catalog or worktree was being read wins over automatic recovery.
    if (!this.pending.delete(chatId) || this.stopping) return;
    // Its reason holds an agent's words: data, cut, never instructions (commit security review, 2026-11-30).
    const data = wrapData("why ion moved this chat", why.slice(0, WHY_CHARS));
    const text = `${chatBrief(events, files)}\n${data}\nCarry on with the work in this worktree and finish the user's request.`;
    // Its request for Auto's judge: the broken run's, kept on the line for a later move; never ion's brief (Plan 26
    // Grok follow-up, 2026-11-30: with none, a harmless read was asked).
    const request = movedRequest(events, { had: end.request, byIon: true });
    const { reason, modelRetry, modelLabel, ...worker } = target;
    const agent = this.d.label(worker.harness);
    const change = modelRetry ? { kind: "model", modelRetry: true } : { kind: "recovered" };
    const line = modelRetry
      ? `Retrying on ${agent} · ${modelLabel ?? worker.model}`
      : `Continued on ${agent} — ${why}`;
    this.line(chatId, {
      ...change,
      text: line.slice(0, 200),
      to: target.harness,
      ...(request ? { request } : {}),
    });
    await this.d
      .start({ chatId, ...worker, text }, { request, ...(reason ? { reason } : {}) })
      .catch((x: unknown) => {
        this.line(chatId, {
          kind: "failed",
          text: `Couldn't go on: ${cleanWhy((x as Error).message)}`.slice(0, 200),
        });
        this.gaveUp(chatId, "failed");
      });
  }

  private async target(
    chatId: string,
    task: IonEvent[],
    rejected: ModelPick | null,
  ): Promise<RecoveryPick | null> {
    if (rejected) {
      const projectId = chatsView.list(this.d.db).find((c) => c.chatId === chatId)?.projectId;
      if (!projectId) return null;
      const text = textOf(task.find(yours));
      const pick = await this.d.rerouteModel?.({ ...rejected, projectId, text });
      if (!pick?.model || (pick.harness === rejected.harness && pick.model === rejected.model)) return null;
      return { ...pick, effort: rejected.effort };
    }
    const tried = new Set(task.filter((e) => e.type === EV.runStarted).map(harnessOf));
    const harness = (await this.d.ready()).find((h) => !tried.has(h));
    return harness ? { harness } : null;
  }

  private line(chatId: string, data: D): void {
    this.d.store.append({ chatId, runId: null, origin: "daemon", type: EV.chatHandoff, data });
  }
}
