import { randomUUID } from "node:crypto";
import { availableParallelism, homedir } from "node:os";
import {
  type ApprovalRequest,
  type GateCall,
  projectRoots,
  ResumeFailed,
  type Session,
} from "@ion/adapter-kit";
import { ionToolsOn, loadUserConfig } from "@ion/config";
import { type Commands, EV } from "@ion/schema";
import { getHarness, type HarnessEntry } from "../adapters/registry.js";
import { agentAsks, byIon, chatCreated, chatFor, memoryOfRun, notRemembered, Readiness } from "./ready.js";
import { runWords, startFailed } from "./run-words.js";
import { UserError } from "../api/errors.js";
import { ionDirsOf } from "../access/index.js";
import type { NeedsService } from "../needs/index.js";
import type { Db, EventStore } from "../store/index.js";
import { createRunQueue, maxRuns, type Queued } from "../scheduler/index.js";
import { type AskOpts, type How, howOf, launchOpts, queuedLines, sentData, waitLine } from "./queued.js";
import { resumeOpts, withKept } from "./kept.js";
import { chatsView } from "../views/chats.js";
import type { HistoryMessage } from "../views/messages.js";
import { freshText, historyOf } from "./history.js";
import { resumable, withMemory } from "./session-memory.js";
import { createWorktree, removeWorktree, stillOurs } from "../workspace/index.js";
import { summarize } from "./brief.js";
import type { GateAnswer } from "../gate/index.js";
import { Approvals } from "./approvals.js";
import { afterOf, type FollowUp, FollowUps, followUpAsk, promptHooks, tryContext } from "./plugin-runs.js";
import type { RunCtx } from "./run-ctx.js";
import type { Between } from "./retry.js";
import { keep, pause, planRetry, type RetryState, type RunError, type TryEnd } from "./retry.js";
import { defaultProject, projectPath } from "./projects.js";
import { type Given, givenToRun, redactor, runMcp, type Served, serversCtx, yourServers } from "./servers.js";
import { type RunKeys, runEnv, runKeys } from "./run-env.js";
import { type LaunchSandbox, launchSandbox } from "./sandbox.js";
import { agentReport, type RunAt, runAtOf } from "./sandbox-report.js";
import { agentText, picksOfRun, type RunPicks, shownPicks } from "../skills/picks.js";
import { dropRunFolders, type OwnForRun, ownOpts, skillsAndOwn, withOwnServers } from "../tools/own-run.js";

type AskArgs = Commands["ask"]["args"];

type Active = { chatId: string; session: Session };
type Launch = {
  h: HarnessEntry;
  /** Its agent's id (its own allow and deny rules apply). */
  harness?: string;
  args: AskArgs;
  chatId: string;
  runId: string;
  cwd: string;
  /** The chat's earlier messages, for a new session that can't resume the old one (the newest, up to its budget). */
  history: HistoryMessage[];
  /** The history is longer than the agent's budget: a new session gets ion's summary and the last messages. */
  long?: { budget: number; brief?: string };
  /** ion's brief handing the chat to this agent (a limit): its text is the summary already. */
  handoff?: true;
  /** The harness session to continue on this try, if any. */
  resume?: string | null;
  /** A Stop hook's follow-up (Plan 24): not a message of yours. */
  followUp?: true;
  /** Its plugins' context for this try's instructions (a new session's, the message's). */
  pluginContext?: string;
  /** This try's first message starts with ion's memory index (its instructions say so only then). */
  index?: boolean;
  /** Its memory, read at its start: "none" (off in its project, or a chat you said not to remember), "project". */
  memory?: "none" | "project";
  projectId: string;
  /** Full access, or Auto (ion decides each action outside the worktree). */
  access: "auto" | "full";
  /** What you asked in this run, as you wrote it (the judge sees this, never the replayed history). */
  request: string;
  /** This run's skills plugin (ion's data folder), when its agent takes skills from ion and some are on. */
  pluginDir?: string;
  /** Its agent's own skill folders left out: ion's of the same name win (the user, 2026-11-29). */
  leaveOut?: { skills: string[] };
  /** "Use ion's tools" is off: none of Settings → Tools for this run (the user, 2026-11-29). */
  noIonTools?: true;
  /** The skills you picked with "/" (the judge is told, in ion's words). */
  picked?: string[];
  // & your MCP servers for this run, read at its start (its retries keep them, whatever changes meanwhile): what
  // its agent is given, what ion's gateway serves (local ones ion runs, stopped when it ends), and what the agent's
  // process may not inherit from ion's environment (your keys' names and values); its agent's own tools ("Use its own
  // tools"), read at its start. & its keys (from launch to its end).
} & Partial<Given & { own: OwnForRun }> &
  RunKeys &
  LaunchSandbox;

const limitIn = (file: string) =>
  maxRuns(loadUserConfig(file).config.resources.max_runs, availableParallelism());

/** Starts runs on harnesses in each chat's own worktree, and stores everything they emit. One run per chat. */
export class RunManager {
  private readonly active = new Map<string, Active>();
  private readonly approvals: Approvals;
  /** Chats with an ask in progress (before their run is active), so two asks can't race. */
  private readonly reserved = new Set<string>();
  private readonly ready = new Readiness();
  /** Chats ion starts waiting for a free slot (resources.max_runs: yours never wait). */
  private readonly queued = new Map<string, { chatId: string; item: Queued }>();
  private readonly queue: ReturnType<typeof createRunQueue>;
  /** Runs that left the queue and haven't ended: interrupt flags, and how to cut a retry's wait short. */
  private readonly between = new Map<string, Between>();
  private stopping = false;
  /** Runs from launch to end, for the gate to find by its key's run. */
  private readonly launches = new Map<string, Launch>();
  /** Told when a chat's run has ended and the chat is free (its queue sends the next). */
  private readonly ends: ((chatId: string) => void)[] = [];
  private readonly follow = new FollowUps();

  constructor(
    private readonly store: EventStore,
    private readonly ctx: RunCtx,
    private readonly needs: NeedsService,
    private readonly db: Db,
  ) {
    // Read now and when Settings changes it (limitChanged), not at every start.
    this.queue = createRunQueue(limitIn(ctx.configFile));
    this.approvals = new Approvals(store, ctx.access, (runId) => !this.stopping && this.active.has(runId), {
      own: { home: homedir(), ionDirs: ionDirsOf(ctx) },
      ...{ askBlocked: ctx.askBlocked, beforeTool: ctx.beforeTool, theirs: ctx.theirs },
    });
  }

  /**
   * `opts.request`: what the judge treats as your request, when the message isn't yours as typed (the run your
   * answer to an agent's question starts is judged by your request from the run that asked).
   */
  async ask(args: AskArgs, opts: AskOpts = {}): Promise<{ chatId: string; runId: string }> {
    const h = getHarness(args.harness ?? "claude-code");
    if (!h) throw new UserError(`Unknown harness: ${args.harness}`);
    // A new chat with no project goes to `default` (made the first time): every thread has a project.
    if (!args.chatId && !args.projectId)
      args = { ...args, projectId: await defaultProject(this.ctx.configFile) };
    const chat = chatFor(this.db, args, opts.title);
    args = withKept(this.store, chat.chatId, h.adapter.id, args);
    // An existing chat stays in its own project: its worktree belongs to that repo.
    const projectId = chat.chatId ? chat.projectId : args.projectId;
    const repo = projectPath(this.ctx.configFile, projectId);
    if (this.stopping) throw new UserError("ion is stopping");
    const key = chat.chatId;
    if (key && this.busy(key)) throw new UserError("This chat is already running");
    if (key) this.reserved.add(key);
    // Counted until its run is queued: a sign-out of this agent waits for it (review of #35, 2026-11-23).
    agentAsks.begin(h.adapter.id);
    let launch: Launch;
    try {
      // Ready, and a model the chat ran on that its agent no longer offers dropped (said once; the user, 2026-11-29).
      const at = { store: this.store, db: this.db, agents: this.ctx.agents };
      args = await this.ready.checkAsk(h, args, { ...at, chatId: key, by: opts.by });
      const picks = await picksOfRun(this.ctx.picks, h.adapter.id, args, projectId);
      const how = howOf(opts, byIon(this.db, key));
      const more = { shown: opts.shown, answers: opts.answers, picks, plugin: opts.plugin, ...how };
      launch = await this.prepare(h, { ...args, ...more }, chat, repo);
      Object.assign(launch, launchOpts(opts));
      this.go(launch, !!how.ions);
      this.follow.noted(launch.chatId, opts.followUp);
    } finally {
      if (key) this.reserved.delete(key);
      agentAsks.end(h.adapter.id);
    }
    return { chatId: launch.chatId, runId: launch.runId };
  }

  /** A chat ion started waits for one of its slots (resources.max_runs); yours starts at once (the user, 2026-11-22). */
  private go(l: Launch, ions: boolean): void {
    if (ions) this.queued.set(l.runId, { chatId: l.chatId, item: this.queue.enqueue(() => this.launch(l)) });
    else void this.launch(l).catch(() => {});
  }

  /** resources.max_runs changed: start the waiting runs that now fit. */
  limitChanged(): void {
    this.queue.setLimit(limitIn(this.ctx.configFile));
  }

  /** Makes the chat's worktree (and the chat, if new), stores your message and queues the run. */
  /** `ask.shown`: what the chat shows as yours, when the text is ion's wording (your answer to a question). */
  private async prepare(
    h: HarnessEntry,
    ask: AskArgs & { shown?: string; answers?: string; picks?: RunPicks; plugin?: AskOpts["plugin"] } & How,
    chat: ReturnType<typeof chatFor>,
    repo: string,
  ): Promise<Launch> {
    const { shown, answers, by, handoff, picks, routed, ions, plugin, ...args } = ask;
    const chatId = chat.chatId ?? `chat_${randomUUID()}`;
    const wt = await createWorktree(repo, this.ctx.dataDir, chatId, chat.title).catch((e: Error) => {
      throw new UserError(e.message);
    });
    if (!chat.chatId) chatCreated(this.store, { chatId, chat, wt, by });
    // `ion ask --no-memory`, Don't remember on a new chat: said before your message (review of #34, 2026-11-23).
    notRemembered(this.store, this.db, chatId, args.noMemory);
    const { history, ...long } = historyOf(this.db, chat.chatId ?? null, h.adapter.contextTokens);
    const projectId = (chat.chatId ? chat.projectId : args.projectId) ?? "";
    // A thread ion started runs in Auto every time: every action there still goes through ion's checks.
    const ionThread = by === "ion" || byIon(this.db, chatId);
    const access = ionThread ? "auto" : (args.access ?? "auto");
    const runId = `run_${randomUUID()}`;
    const sent = { ...sentData({ text: args.text, shown, answers, handoff, plugin }), ...shownPicks(picks) };
    this.store.append({ chatId, runId, origin: "daemon", type: EV.messageSent, data: sent });
    // Why it waits is decided now, once the worktree is made (the slots may have freed meanwhile).
    const waiting = ions ? waitLine(this.queue) : undefined;
    queuedLines(this.store, { ...args, chatId, runId, access, harness: h.adapter.id }, { routed, waiting });
    // The agent gets your words with what you picked, its way; the judge and the chat keep your words.
    const a = { ...args, text: agentText(args.text, h.adapter.picks, picks) };
    const l = {
      ...{ h, harness: h.adapter.id, args: a, chatId, runId, cwd: wt.path, history, projectId, access },
      ...{ request: args.text, ...long, ...(handoff ? { handoff } : {}) },
    };
    // The judge is told what you picked, in ion's words.
    const picked = shownPicks(picks).skills;
    return picked ? { ...l, picked } : l;
  }

  /**
   * Runs a queued run to its end, retrying per the retry rule: each try is a new session in the same worktree
   * with the original text. Resolves when the run ends, which frees its queue slot.
   */
  private async launch(l: Launch): Promise<void> {
    this.queued.delete(l.runId);
    const memory = memoryOfRun(this.ctx.configFile, this.db, l);
    if (memory) l.memory = memory;
    // "Use ion's tools" off (the user, 2026-11-29): none of Settings → Tools for this run, read once at its start.
    if (!ionToolsOn(loadUserConfig(this.ctx.configFile).config)) l.noIonTools = true;
    Object.assign(l, runKeys(this.ctx.mcp?.grants, l, !!(this.ctx.gate && l.h.adapter.gateCall)));
    this.launches.set(l.runId, l);
    const b: Between = { chatId: l.chatId, interrupt: false };
    this.between.set(l.runId, b);
    let follow: Awaited<ReturnType<FollowUps["after"]>>;
    try {
      // A Stop hook's follow-up isn't a message of yours: no UserPromptSubmit (Task 4 review, Minor 2).
      const blocked = l.followUp ? null : await promptHooks(this.events(l), l, b);
      if (blocked !== null) return this.endFailed(l.chatId, l.runId, "hook_blocked", blocked);
      await this.setUp(l);
      const status = await this.tries(l, b);
      if (status === null) return;
      // Its end is written first: the chat isn't busy while a Stop hook runs (Task 4 review, Minor 6).
      this.finish(l, status);
      if (status === "done") follow = await this.follow.after(this.events(l), l);
    } finally {
      // A run's local servers never outlive it.
      await l.bridges?.close();
      void l.blockedWatch?.end();
      // Its skills plugin and its agent's home go too, without holding up the chat (its next run has its own).
      dropRunFolders(this.ctx, l.runId);
      this.store.endRedaction(l.runId);
      this.between.delete(l.runId);
      this.ctx.mcp?.grants.revoke(l.runId);
      this.launches.delete(l.runId);
      this.approvals.forget(l.runId);
      this.ended(l.chatId);
      if (follow) void this.followUp(l, follow);
    }
  }

  /** A run's skills, its agent's own tools, its sandbox and servers, and its keys redacted. */
  private async setUp(l: Launch): Promise<void> {
    Object.assign(l, await skillsAndOwn(this.ctx, l));
    Object.assign(l, launchSandbox(l.h.adapter.sandbox, this.ctx, { ...l, harness: l.h.adapter.id }));
    Object.assign(l, await agentReport(this.ctx.report, { ...l, harness: l.h.adapter.id, label: l.h.label }));
    const servers = l.noIonTools ? undefined : this.ctx.servers;
    const yours = withOwnServers(await yourServers(this.store, servers, l), l.own);
    // Every key of the run (its agent's own too): redacted from every event of the run, wherever it's stored from.
    const redact = redactor([...yours.secrets, l.mcpKey, l.gateKey, l.cliKey]);
    this.store.redactRun(l.runId, redact);
    const o = { ion: this.ionServer(l), redact, ...serversCtx(this.ctx) };
    Object.assign(l, givenToRun(this.store, l, yours, o));
  }

  /** Its tries, retried per the retry rule: how the run ended (null: ion is stopping). */
  private async tries(l: Launch, b: Between): Promise<string | null> {
    const state: RetryState = { tries: 0, effortRetried: false, effort: l.args.effort ?? null };
    for (;;) {
      if (this.stopping) return null;
      state.tries++;
      const end = await this.tryInContext(
        { ...l, args: { ...l.args, effort: state.effort ?? undefined } },
        b,
      );
      const retry = planRetry(this.store, { ...l, state, end, b }, this.ctx.random ?? Math.random);
      if (!retry) return end.status;
      if (!(await pause(b, retry.delayS, this.stopping))) return "interrupted";
    }
  }

  /** A Stop hook's follow-up: a message in the plugin's name; the judge keeps your own request. */
  private followUp(l: Launch, f: FollowUp) {
    return this.ask(...followUpAsk(l, f)).catch(() => {});
  }

  /** `fn` hears each time a chat's run ends, however it ended, once the chat is free for its next. */
  onEnded(fn: (chatId: string) => void): void {
    this.ends.push(fn);
  }

  private ended(chatId: string): void {
    if (!this.stopping) for (const fn of this.ends) fn(chatId);
  }

  /** Whether the chat has a run starting, waiting or going. */
  busy(chatId: string): boolean {
    return this.reserved.has(chatId) || this.runOf(chatId) !== undefined;
  }

  /** Stops the chat's run, as Esc twice does (nothing when none is going). */
  async stopChat(chatId: string): Promise<void> {
    const runId = this.runOf(chatId);
    if (runId) await this.interrupt(runId);
  }

  /** ion's own MCP server for a run: its URL and the run's key (also the key for ion's gateway). */
  private ionServer(l: Launch): { url: string; key: string; index: boolean; memory: boolean } | null {
    if (!this.ctx.mcp || !l.mcpKey) return null;
    return { url: this.ctx.mcp.url(), key: l.mcpKey, index: !!l.index, memory: l.memory !== "none" };
  }

  /** A daemon-side error for a run; nothing is stored once ion is stopping (the run's end is already written). */
  private daemonError(chatId: string, runId: string, data: RunError): void {
    if (!this.stopping) this.store.append({ chatId, runId, origin: "daemon", type: EV.error, data });
  }

  private finish(l: Launch, status: string): void {
    // From here a stop must not end this run a second time (found 2026-11-28; its servers still close after this).
    Object.assign(this.between.get(l.runId) ?? {}, { ended: true });
    const [{ chatId, runId }, data] = [l, { status }];
    if (!this.stopping) this.store.append({ chatId, runId, origin: "daemon", type: EV.runFinished, data });
  }

  /**
   * One try with the chat's context: resume the chat's last session on this harness when there is one, else a
   * new session with the chat's history before your message. A session the harness can't resume falls back to
   * the history right away (not a try of its own, and no error stored).
   */
  private async tryInContext(l: Launch, b: Between): Promise<TryEnd> {
    const resume = b.noResume ? null : resumable(chatsView.session(this.db, l.chatId), l);
    // A long chat's new session (not a handoff's: its message is a brief already) gets ion's summary of the chat.
    const brief = () => summarize({ store: this.store, configFile: this.ctx.configFile }, l, b);
    const fresh = async () => {
      const first = freshText(await brief(), this.ctx.mcp?.memory);
      const pluginContext = await tryContext(this.events(l), l, b, true);
      return { ...l, resume: null, index: first.index, args: { ...l.args, text: first.text }, pluginContext };
    };
    if (!resume) return this.tryOnce(await fresh(), b);
    const pluginContext = await tryContext(this.events(l), l, b, false);
    const end = await this.tryOnce({ ...l, resume, pluginContext }, b);
    if (end.error?.code !== "resume_failed") {
      // A resumed session that fails for real (e.g. its context is too long) isn't resumed again.
      if (end.status === "failed" && end.error && !end.error.retryable) b.noResume = true;
      return end;
    }
    if (b.interrupt || this.stopping) return { status: b.interrupt ? "interrupted" : "failed", error: null };
    return this.tryOnce(await fresh(), b);
  }

  /** One try: start a session, send the text, store what it emits. A failed start is a failed try. */
  private async tryOnce(l: Launch, b: Between): Promise<TryEnd> {
    let session: Session;
    try {
      session = await this.start(l);
    } catch (e) {
      if (e instanceof ResumeFailed)
        return { status: "failed", error: { code: "resume_failed", retryable: false, message: e.message } };
      this.daemonError(l.chatId, l.runId, startFailed(e as Error, l, this.ctx.agents));
      return { status: "failed", error: null };
    }
    // Stopped or interrupted while the harness started: close it without sending the prompt.
    if (this.stopping || b.interrupt) {
      await session.close().catch(() => {});
      return { status: b.interrupt ? "interrupted" : "failed", error: null };
    }
    this.active.set(l.runId, { chatId: l.chatId, session });
    try {
      await session.send({ text: l.args.text });
    } catch (e) {
      this.active.delete(l.runId);
      await session.close().catch(() => {});
      const error = { code: "crash", retryable: true, message: (e as Error).message };
      this.daemonError(l.chatId, l.runId, error);
      return { status: "failed", error };
    }
    return this.pump(session, l);
  }

  async interrupt(runId: string): Promise<void> {
    const waiting = this.queued.get(runId);
    if (waiting?.item.cancel()) {
      this.queued.delete(runId);
      const data = { status: "interrupted" };
      this.store.append({ chatId: waiting.chatId, runId, origin: "daemon", type: EV.runFinished, data });
      this.ended(waiting.chatId);
      return;
    }
    const b = this.between.get(runId);
    if (!b) throw new UserError("That run isn't running");
    b.interrupt = true;
    b.wake?.();
    const run = this.active.get(runId);
    if (!run) return; // starting or waiting to retry: it stops there
    this.needs.supersedeRun(runId); // a waiting permission request gets "deny", so the harness can stop
    await run.session.interrupt();
  }

  /**
   * Removes the chat's worktree (its branch and commits stay) and marks it archived. `repo`: its project's folder,
   * for a project already out of your config (being removed).
   */
  async archive(chatId: string, repo?: string): Promise<void> {
    if (this.busy(chatId)) throw new UserError("Stop the chat's run first");
    const chat = chatFor(this.db, { chatId, text: "" });
    const worktree = chatsView.worktree(this.db, chatId);
    if (worktree) await removeWorktree(repo ?? projectPath(this.ctx.configFile, chat.projectId), worktree);
    this.needs.supersedeChat(chatId);
    this.store.append({ chatId, runId: null, origin: "daemon", type: EV.chatArchived, data: {} });
  }

  /** ion is stopping: every active run ends as failed, and its harness session is closed. */
  async shutdown(): Promise<void> {
    this.stopping = true;
    for (const [runId, { chatId, item }] of this.queued)
      if (item.cancel()) this.endFailed(chatId, runId, "daemon_stopped", "ion stopped");
    this.queued.clear();
    for (const [runId, b] of [...this.between].filter(([, x]) => !x.ended)) {
      b.wake?.();
      this.needs.supersedeRun(runId);
      this.endFailed(b.chatId, runId, "daemon_stopped", "ion stopped");
    }
    for (const { session } of this.active.values()) await session.close().catch(() => {});
    this.active.clear();
    await Promise.all([...this.launches.values()].map((l) => l.bridges?.close()));
  }

  /** Runs a crash left without an end (still queued or running) are closed as failed. */
  closeUnfinishedRuns(rows: { runId: string; chatId: string | null; status: string }[]): void {
    for (const r of rows)
      if (r.status === "running" || r.status === "queued") {
        this.needs.supersedeRun(r.runId);
        this.endFailed(r.chatId, r.runId, "daemon_restarted", "ion stopped before this run finished");
      }
  }

  /** The chat's run waiting for a slot or going, if any. */
  private runOf(chatId: string): string | undefined {
    return [...this.queued, ...this.between].find(([, r]) => r.chatId === chatId)?.[0];
  }

  private endFailed(chatId: string | null, runId: string, code: string, message: string): void {
    const data = { code, retryable: false, message };
    this.store.append({ chatId, runId, origin: "daemon", type: EV.error, data });
    this.store.append({ chatId, runId, origin: "daemon", type: EV.runFinished, data: { status: "failed" } });
  }

  private async start(l: Launch): Promise<Session> {
    const roots = projectRoots(stillOurs(this.ctx.dataDir, l.chatId, l.cwd)); // checked again (re-review 2)
    return l.h.adapter.start({
      cwd: l.cwd,
      model: l.args.model ?? null,
      effort: l.args.effort ?? null,
      ...(l.resume ? resumeOpts(this.store, l.chatId, l.resume) : {}),
      env: runEnv(l, this.ctx.ionBin, this.ctx.port?.()),
      ...(l.sandbox ? { sandbox: l.sandbox } : {}),
      ...(this.ctx.gate && l.gateKey ? { gate: { url: `${this.ctx.gate.url()}/${l.gateKey}` } } : {}),
      ...runMcp(this.ionServer(l), l.servers, l.envDrop),
      ...(l.pluginContext ? { context: l.pluginContext } : {}),
      ...(l.pluginDir ? { pluginDir: l.pluginDir } : {}),
      ...(l.leaveOut ? { leaveOut: l.leaveOut } : {}),
      // With a home of ion's for an agent that loads what it finds by itself (Grok): only what ion gives it loads.
      ...ownOpts(l.own, this.ctx.dataDir, l.runId),
      signal: new AbortController().signal,
      decide: (req: ApprovalRequest) => this.approvals.decide(l, req, roots),
      holding: this.approvals.holding(l.runId),
    });
  }

  /** A run's chat, project, access and your request, while it's going (ion's sandbox decisions); null once it ended. */
  runAt = (runId: string): RunAt | null => runAtOf(runId, this.launches.get(runId));

  /** What you asked in a run, while it's queued or going (the judge's "request"); null once it ended. */
  requestOf = (runId: string): string | null => this.launches.get(runId)?.request ?? null;

  /** A tool call a run's hook reported (its gate key's run); null when the harness's payload isn't one. */
  async gate(runId: string, payload: unknown): Promise<GateAnswer | null> {
    const l = this.launches.get(runId);
    const call = l?.h.adapter.gateCall?.(payload);
    if (!l || !call) return null;
    return this.approvals.gate(l, call, projectRoots(l.cwd));
  }

  /** A call that ran, from a run's after-tool hook: what plugins' hooks add for its agent; null if it isn't one. */
  after = (runId: string, payload: unknown, o: { tooLarge?: true } = {}) =>
    afterOf(this.events(this.launches.get(runId)), this.launches.get(runId), payload, {
      gate: this.approvals,
      ...o,
    });

  /** Plugins' hooks for a run: none while "Use ion's tools" is off (the user, 2026-11-29). */
  private events(l: { noIonTools?: true } | undefined) {
    return l?.noIonTools ? undefined : this.ctx.pluginEvents;
  }

  /** One of your servers given to a running run, for ion's gateway; null once the run ended. */
  upstream(runId: string, name: string): Served | null {
    return this.launches.get(runId)?.upstreams?.get(name) ?? null;
  }

  /** A tools/call at ion's gateway for a run: decided like the run's other calls. */
  async gateMcp(runId: string, call: GateCall): Promise<GateAnswer> {
    const l = this.launches.get(runId);
    return l
      ? this.approvals.gateway(l, call, projectRoots(l.cwd))
      : { decision: "deny", reason: "This run has ended" };
  }

  /** Stores what a session emits, except its run.finished: whether the run ends or retries is decided above. */
  private async pump(session: Session, l: Launch): Promise<TryEnd> {
    const { chatId, runId } = l;
    const end: TryEnd = { status: "failed", error: null };
    try {
      for await (const e of runWords(session.events(), l, this.ctx.agents)) {
        if (this.stopping) break;
        if (keep(e, end))
          this.approvals.noteStored(
            this.store.append({ ...withMemory(e, l.memory), chatId, runId, origin: "adapter" }),
          );
      }
    } catch (e) {
      // The harness stream broke (a crashed CLI): transient.
      end.error = { code: "crash", retryable: true, message: (e as Error).message };
      this.daemonError(chatId, runId, end.error);
    } finally {
      this.needs.supersedeRun(runId);
      this.active.delete(runId);
      await session.close().catch(() => {});
    }
    return end;
  }
}
