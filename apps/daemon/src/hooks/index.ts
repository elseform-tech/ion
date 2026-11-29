import { existsSync, lstatSync } from "node:fs";
import type { CheckedCall, ClaudeCall } from "@ion/adapter-kit";
import { dirname } from "node:path";
import { type HookEntry, loadUserConfig, type UserConfig } from "@ion/config";
import { EV, type HookEvent, type HookLast, type IonEvent, stripControl } from "@ion/schema";
import type { Sign } from "../secrets/consent-key.js";
import type { Db, EventStore } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { hookEnv, type HookResult, stopHooks } from "../workspace/hooks.js";
import { pluginsDirOf } from "../tools/plugins/paths.js";
import { type HookPart, type PluginSay, runPluginHooks } from "./compat.js";
import { type EventInput, type EventSay, runEventHooks } from "./compat-events.js";
import { letOut, ownBox, partBox, plansFor } from "./boxes.js";
import { ownWorktree } from "./folder.js";
import type { RunAt, SandboxReport } from "../needs/blocked-watch.js";
import { type HookPlan, type OutsideGate, type ownThing, partThing, wasBlocked } from "./outside.js";
import { type HookBox, runBoxed } from "./reach.js";
import { hookEventOf } from "./catalog.js";
import { maskKeys } from "./mask.js";
import { activeHooks, endedByIon, projectOf, Slots } from "./parts.js";

export { BUILT_IN, CATALOG } from "./catalog.js";

/**
 * How long a hook may run: a minute, and 10 seconds before a tool runs (the call waits for it), 15 seconds for all of
 * one call's hooks together; at most 4 hook processes at once for one run.
 */
export const LIMITS = { eventMs: 60_000, beforeMs: 10_000, budgetMs: 15_000, perRun: 4 };
/** The stream each hook's runs are kept on (`hook.ran`). */
const STREAM = "hooks";
const NOTIFY = "notify";
/**
 * What your "Before a tool runs" hooks and plugins' PreToolUse hooks say of a call: refuse it, or that a check didn't
 * finish; `note`, what the step shows (a plugin's hook cut at its time, or its warning).
 */
export type BeforeAnswer = PluginSay;
/** How much of a refusal's stderr the agent is told. */
const REASON_MAX = 300;
/** Said first in what's kept of a hook that ran writing nothing, its chat's worktree having failed its check. */
const UNCHECKED = "ion: the chat's worktree isn't as ion made it, so this hook ran writing nothing\n";
/** How much of a hook's output is kept. */
const TAIL_MAX = 2000;
/** Whether anything is at the path, a link included (followed or not). */
const isThere = (p: string) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
/** How many recent runs are read back at start, for each hook's last result. */
const LAST_READ = 2000;

/** `cwd`: the run's folder (its chat's worktree), where its hooks run. */
type Run = { chatId: string; runId: string; projectId: string; cwd?: string };
type Call = { toolName: string; kind: string; summary: string; input: Record<string, unknown> };
/** A run asking plugins' hooks: its agent (whose names the call is in) and its access. */
type PluginRun = Run & { harness?: string; access?: "auto" | "full" };
/** The run's plugin hook parts, and its agent's call in Claude's names. */
type PluginHooks = { parts: HookPart[]; translate: (call: CheckedCall) => ClaudeCall[]; split?: boolean };
/**
 * Where an event happened: its project (id and name) and chat (id and title), when it has them; `cwd` the folder its
 * hooks run in.
 */
type Where = {
  projectId: string | null;
  project: string | null;
  chatId: string | null;
  chat: string | null;
  cwd?: string;
};
type Job = () => Promise<void>;

const dayOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const cwdOf = (r: { cwd?: string }) => (r.cwd ? { cwd: r.cwd } : {});
/** A checked call in ion's words, for the judge's sandbox question. */
const callOfChecked = (c: CheckedCall) => ({
  toolName: c.toolName,
  kind: c.kind,
  summary: c.summary,
  input: c.input,
});
const accessOf = (r: { access?: "auto" | "full" }) => (r.access ? { access: r.access } : {});

const failedBody = (name: string, timedOut: boolean) =>
  timedOut ? `The hook “${name}” took too long` : `The hook “${name}” failed`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();

/**
 * Your hooks on ion's events: each event's hooks (turned on in the app for what they run now, for the event's
 * project or every project) run in the chat's worktree (else the project's folder), one at a time per hook (one more waits, the rest are
 * dropped). "Before a tool runs" hooks run in order for each call; the first that exits 2 refuses it. Each run is
 * kept as `hook.ran` (keys masked); a hook that fails or takes too long is said once a day, as a notification.
 */
export class Hooks {
  private readonly slots = new Map<string, { next?: Job }>();
  private readonly inflight = new Set<Promise<unknown>>();
  private readonly lasts = new Map<string, HookLast>();
  private readonly reported = new Map<string, string>();
  /** The process group of every hook running now (all stopped when ion stops). */
  private readonly live = new Set<number>();
  private readonly limits: typeof LIMITS;
  private readonly now: () => Date;
  private readonly perRun: Slots;
  private unsubscribe: (() => void) | null = null;
  private stopped = false;

  constructor(
    private readonly o: {
      store: EventStore;
      db: Db;
      configFile: string;
      /** Signs consent records with this install's key (a hook is on only with a record that verifies). */
      sign: Sign;
      limits?: typeof LIMITS;
      now?: () => Date;
      /** Masks your keys in what's kept of a hook's output. */
      mask?: (text: string) => Promise<string>;
      /** Linux: asks when the sandbox blocked a hook's write outside the chat's folder; what you let out (2026-11-29). */
      outside?: OutsideGate;
      /** macOS: what the OS says ion's sandbox blocked, and how it's decided (the user, 2026-11-29). */
      report?: SandboxReport;
      /** A run's chat, access and request: a hook in a Full run writes as the agent does. */
      runAt?: (runId: string) => RunAt | null;
    } & HookBox,
  ) {
    this.limits = o.limits ?? LIMITS;
    this.now = o.now ?? (() => new Date());
    this.perRun = new Slots(this.limits.perRun);
    for (const e of o.store.read({ chatId: STREAM, types: [EV.hookRan], newest: true, limit: LAST_READ })) {
      const d = e.data as { hookId: string; ok: boolean; code: number | null; tail: string };
      this.lasts.set(d.hookId, { ok: d.ok, at: e.ts, code: d.code, tail: d.tail });
    }
  }

  /** Listens to every stored event; returns how to stop. */
  start(): () => void {
    this.stopped = false;
    const off = this.o.store.onAppend((e) => this.heard(e));
    this.unsubscribe = off;
    return off;
  }

  /** ion stops: hooks hear nothing more; every running hook is stopped, with all it started. */
  readonly stop = (): void => {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const s of this.slots.values()) delete s.next;
    stopHooks(this.live);
  };

  /** A hook's last run, if it ran. */
  last(id: string): HookLast | undefined {
    return this.lasts.get(id);
  }

  /** Resolves once no hook is running or waiting (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }

  /**
   * A tool call about to run: your "Before a tool runs" hooks for the run's project, in order, each up to 10
   * seconds and 15 in all (the rest are skipped after that), at most 4 hook processes at once for the run. The first
   * that exits 2 refuses it, with the start of its stderr as the reason. One that fails, hangs or is skipped lets the
   * call go on (reported), and Auto-approval is told in one line.
   */
  beforeTool(run: Run, call: Call): Promise<BeforeAnswer> {
    return this.track(this.before(run, call));
  }

  private async before(run: Run, call: Call): Promise<BeforeAnswer> {
    const c = this.config();
    const { list, unverified } = await activeHooks(c, this.o.sign, {
      event: "tool.before",
      projectId: run.projectId,
    });
    // Hooks ion couldn't check, or ion stopping: the call isn't let through as if they'd said yes.
    if (this.stopped) return list.length || unverified ? { failed: true } : null;
    const where = { ...this.where(c, run.projectId, run.chatId), ...(run.cwd ? { cwd: run.cwd } : {}) };
    const data = { tool: call.toolName, kind: call.kind, summary: call.summary, input: call.input };
    const payload = { type: "tool.before", chatId: run.chatId, runId: run.runId, data };
    const started = Date.now();
    let missed = unverified;
    for (const h of list) {
      const r = await this.beforeOne(run.runId, h, { ...where, started }, payload);
      if (r?.code === 2) return { reason: await this.reasonOf(h, r) };
      if (!r || r.code !== 0) missed = true;
    }
    return missed ? { failed: true } : null;
  }

  /**
   * One hook on a call, in one of the run's slots, within what's left of the call's budget once its turn comes
   * (null: none left, so it's skipped).
   */
  private async beforeOne(runId: string, h: HookEntry, w: Where & { started: number }, payload: object) {
    const give = await this.perRun.take(runId);
    try {
      const left = this.limits.budgetMs - (Date.now() - w.started);
      if (left <= 0 || this.stopped) return null;
      const limitMs = Math.min(this.limits.beforeMs, left);
      return await this.runOne(h, "tool.before", payload, { ...w, limitMs });
    } finally {
      give();
    }
  }

  /**
   * Plugins' PreToolUse hooks on a call (Plan 24 Task 3), after yours and in the same place in the gate's order: each
   * in turn, in the chat's worktree, through the Claude-compatible runner. The first refusal stands. Never on an
   * ion's turn (its chat is `ion:…`): ion's own turns run no plugin hooks.
   */
  pluginsBefore(run: PluginRun, call: CheckedCall, o: PluginHooks): Promise<BeforeAnswer> {
    if (run.chatId.startsWith("ion:") || !o.parts.length) return Promise.resolve(null);
    return this.track(this.plugins(run, call, o));
  }

  private async plugins(run: PluginRun, call: CheckedCall, o: PluginHooks): Promise<BeforeAnswer> {
    if (this.stopped) return { failed: true };
    const where = {
      chatId: run.chatId,
      runId: run.runId,
      projectId: run.projectId,
      call: callOfChecked(call),
    };
    const p = this.pluginPlace(
      run,
      await letOut(this.o.outside, o.parts, run.chatId),
      await plansFor(this.o, o.parts, where),
    );
    const at = { run: { ...p.run, ...(o.split ? { split: true } : {}) }, box: p.box };
    return runPluginHooks(o.parts, o.translate(call), at, p.keeper);
  }

  /**
   * Plugins' hooks on a message, a new agent session or a turn's end (Plan 24 Task 4), where and as their PreToolUse
   * hooks run; never on an ion's turn.
   */
  pluginsOn(run: PluginRun, input: EventInput, parts: HookPart[]): Promise<EventSay> {
    if (run.chatId.startsWith("ion:") || !parts.length || this.stopped) return Promise.resolve({});
    const at = { chatId: run.chatId, runId: run.runId, projectId: run.projectId };
    return this.track(
      Promise.all([letOut(this.o.outside, parts, run.chatId), plansFor(this.o, parts, at)]).then(
        ([out, plans]) => {
          const p = this.pluginPlace(run, out, plans);
          return runEventHooks(parts, input, { run: p.run, box: p.box }, p.keeper);
        },
      ),
    );
  }

  /** A line in the run's chat: what a plugin's hook on an event noted, or that it didn't finish. */
  noteOn(run: { chatId: string; runId: string }, text: string): void {
    const data = { text: text.slice(0, 1000) };
    this.o.store.append({ chatId: run.chatId, runId: run.runId, origin: "daemon", type: EV.hookNoted, data });
  }

  /**
   * Where a plugin's hook runs, as your hooks do (#58): in the chat's checked worktree, in a sandbox that writes only
   * there and in a temp folder of its own (TMPDIR), removed when it ends (`done`); a worktree that failed its check:
   * the project's folder, writing nothing but that temp folder. The plugin's own limits are added by the runner.
   */
  private pluginPlace(run: PluginRun, out: Set<string> = new Set(), plans = new Map<string, HookPlan>()) {
    const w = { projectId: run.projectId, project: null, chatId: run.chatId, chat: null, ...cwdOf(run) };
    const folder = this.folderOf(w);
    const sb = this.o.sandbox;
    // Each part its own worktree sandbox and temp folder (scan, 2026-11-28); none to be had: it writes nothing. One
    // you let out writes as the run does; one the sandbox blocked is asked about (the user, 2026-11-29).
    const own =
      sb && (folder.worktree || folder.unchecked)
        ? {
            perPart: (part: HookPart) => partBox(sb, folder.worktree ?? null, part, { out, plans }),
            nothing: { ...sb, paths: { ...sb.paths, write: [], writeOnly: true } },
            ran: (part: HookPart, r: HookResult) =>
              plans.get(partThing(part).key)?.start
                ? undefined
                : this.afterRun(partThing(part), r, out.has(partThing(part).key), run),
          }
        : {};
    const box = {
      ...{ plugins: pluginsDirOf(this.o.configFile), live: this.live },
      ...(sb ? { sandbox: sb } : {}),
      ...own,
    };
    const keeper = {
      keep: (id: string, r: HookResult) => this.keep(id, r, true, folder.unchecked),
      mask: (t: string) => this.mask(t),
    };
    const at = {
      runId: run.runId,
      chatId: run.chatId,
      cwd: folder.cwd,
      agent: run.harness ?? "",
      ...accessOf(run),
    };
    return { run: at, box, keeper };
  }

  /** A hook ran: one let out uses up an Allow once; one the sandbox blocked is asked about in its chat. */
  private afterRun(
    t: ReturnType<typeof ownThing>,
    r: HookResult,
    wasOut: boolean,
    at: { chatId?: string | null; runId?: unknown },
  ): void {
    const gate = this.o.outside;
    if (!gate || !at.chatId) return;
    if (wasOut) return gate.used(t.key, at.chatId);
    if (!wasBlocked(r) || typeof at.runId !== "string") return;
    void gate.blocked(t, { chatId: at.chatId, runId: at.runId }).catch(() => {});
  }

  private heard(e: IonEvent): void {
    const event = hookEventOf(e);
    if (!event || this.stopped) return;
    // A run ion's own stop or restart ended: the chat didn't fail.
    if (event === "run.failed" && endedByIon(this.o.store, e.runId)) return;
    void this.track(this.startFor(event, e)).catch((err: Error) => {
      // A hook that couldn't be started never stops what raised the event.
      console.warn(`ion couldn't run hooks: ${err.message}`);
    });
  }

  private async startFor(event: HookEvent, e: IonEvent): Promise<void> {
    const c = this.config();
    const projectId = projectOf(this.o.db, e);
    const where = this.where(c, projectId, e.chatId);
    const { list } = await activeHooks(c, this.o.sign, { event, projectId });
    for (const h of list)
      this.queue(h.id, async () => {
        await this.runOne(h, event, e, where);
      });
  }

  /** One at a time per hook: one more waits; the rest are dropped. */
  private queue(id: string, job: Job): void {
    const slot = this.slots.get(id);
    if (slot) {
      slot.next ??= job;
      return;
    }
    this.slots.set(id, {});
    void this.track(this.drain(id, job));
  }

  private async drain(id: string, first: Job): Promise<void> {
    let job: Job | undefined = first;
    while (job && !this.stopped) {
      await job().catch(() => {});
      const slot = this.slots.get(id);
      job = slot?.next;
      if (slot) delete slot.next;
    }
    this.slots.delete(id);
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.inflight.add(p);
    void p.finally(() => this.inflight.delete(p)).catch(() => {});
    return p;
  }

  /** One hook's run, up to `w.limitMs` (else a minute), kept as `hook.ran`; a failure is reported. */
  private async runOne(
    h: HookEntry,
    event: HookEvent,
    payload: object,
    w: Where & { limitMs?: number },
  ): Promise<HookResult> {
    const before = event === "tool.before";
    const folder = this.folderOf(w);
    const runId = (payload as { runId?: unknown }).runId;
    const { thing, out, box, watch } = await ownBox(this.o, h, { ...w, folder, payload, runId });
    const run = {
      live: this.live,
      run: h.run,
      stdin: JSON.stringify({ ...payload, project: w.project, chat: w.chat }),
      env: {
        ...hookEnv({
          event,
          ...(w.projectId ? { project: w.projectId } : {}),
          ...(w.chatId ? { chat: w.chatId } : {}),
          ...(folder.shown ? { worktree: folder.shown } : {}),
        }),
        ...(box ? { TMPDIR: box.tmp, TMP: box.tmp, TEMP: box.tmp } : {}),
      },
      cwd: folder.cwd,
      limitMs: w.limitMs ?? this.limits.eventMs,
    };
    const r = await runBoxed(box ? { ...this.o, sandbox: box.sandbox } : this.o, run, w).finally(() =>
      box?.done(),
    );
    if (watch) await watch.end();
    else if (box) this.afterRun(thing, r, out, { chatId: w.chatId, runId });
    if (!(await this.keep(h.id, r, before, folder.unchecked))) this.report(h, r.timedOut);
    return r;
  }

  /**
   * A hook's run, kept as `hook.ran` (keys masked) and as its last; whether it went well. `unchecked`: it ran writing
   * nothing, its chat's worktree having failed its check (said first in what's kept).
   */
  private async keep(hookId: string, r: HookResult, before: boolean, unchecked?: true): Promise<boolean> {
    const ok = r.code === 0 || (before && r.code === 2);
    const tail = `${unchecked ? UNCHECKED : ""}${await this.mask(r.tail)}`.slice(0, TAIL_MAX);
    const at = this.now().toISOString();
    this.o.store.append({
      chatId: STREAM,
      runId: null,
      origin: "daemon",
      type: EV.hookRan,
      data: { hookId, ok, code: r.code, ms: r.ms, tail },
    });
    this.lasts.set(hookId, { ok, at, code: r.code, tail });
    return ok;
  }

  /** A test run of a hook (doctor): in your home folder, with a test event, sandboxed like any hook run; not kept. */
  testRun(h: HookEntry, home: string, limitMs: number): Promise<HookResult> {
    const run = {
      ...{ run: h.run, stdin: JSON.stringify({ type: h.event, test: true }), cwd: home },
      ...{ env: hookEnv({ event: h.event }), limitMs, live: this.live },
    };
    return runBoxed(this.o, run, {});
  }

  private mask(text: string): Promise<string> {
    if (!text) return Promise.resolve(text);
    return (this.o.mask ?? ((t: string) => maskKeys(t, this.o.configFile)))(text).catch(() => "");
  }

  private async reasonOf(h: HookEntry, r: HookResult): Promise<string> {
    const said = stripControl(r.stderr).replace(/\s+/g, " ").trim().slice(0, REASON_MAX);
    return said ? await this.mask(said) : `The hook “${h.name}” said no`;
  }

  /**
   * A hook that failed: said once a day per hook, never on every event. Across a restart: a failure of this hook
   * earlier today (its runs are kept) was said then.
   */
  private report(h: HookEntry, timedOut: boolean): void {
    const now = this.now();
    const day = dayOf(now);
    if (this.reported.get(h.id) === day) return;
    this.reported.set(h.id, day);
    const failures = this.o.store
      .read({ chatId: STREAM, types: [EV.hookRan], since: startOfDay(now) })
      .filter((e) => {
        const d = e.data as { hookId?: unknown; ok?: unknown };
        return d.hookId === h.id && d.ok === false;
      });
    if (failures.length > 1) return;
    const data = { title: "ion", body: failedBody(h.name, timedOut).slice(0, 400), kind: "needs" };
    this.o.store.append({ chatId: NOTIFY, runId: null, origin: "daemon", type: EV.notify, data });
  }

  private config(): UserConfig {
    return loadUserConfig(this.o.configFile).config;
  }

  private where(c: UserConfig, projectId: string | null, chatId: string | null): Where {
    const p = projectId ? c.projects.find((x) => x.id === projectId) : undefined;
    const chat = chatId ? chatsView.list(this.o.db).find((x) => x.chatId === chatId) : undefined;
    return { projectId, project: p ? (p.name ?? p.id) : null, chatId, chat: chat?.title ?? null };
  }

  /** The project's folder, else ion's home folder. */
  private projectFolder(projectId: string | null): string {
    const p = projectId ? this.config().projects.find((x) => x.id === projectId) : undefined;
    return p && existsSync(p.path) ? p.path : dirname(this.o.configFile);
  }

  /**
   * Where a hook runs: the chat's own worktree (checked, never one swapped for a link, by its real path) in a sandbox
   * no broader than the agent's (`worktree`); with no sandbox to hold code the agent could plant there, the project's
   * folder instead (automated scan, 2026-11-28); else ion's home folder. `shown`: the worktree, given to the hook as
   * ION_WORKTREE, so it can go there itself. `unchecked`: something is where the worktree was, and it failed the check
   * (a link put in its place): the hook runs in the project's folder writing nothing but its own temp folder.
   */
  private folderOf(w: Where): { cwd: string; worktree?: string; shown?: string; unchecked?: true } {
    const wt = w.cwd ?? (w.chatId ? chatsView.worktree(this.o.db, w.chatId) : null);
    const sb = this.o.sandbox;
    const own = wt && sb ? ownWorktree(wt, w.chatId, sb) : null;
    if (own) return { cwd: own, worktree: own, shown: own };
    const cwd = this.projectFolder(w.projectId);
    // Something there that failed the check (a link put in its place): the hook writes nothing (security look).
    if (wt && sb && isThere(wt)) return { cwd, unchecked: true };
    return { cwd, ...(wt && !sb && existsSync(wt) ? { shown: wt } : {}) };
  }
}
