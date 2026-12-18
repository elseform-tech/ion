import { waitingWhy } from "./answer.js";
import type { ThreadPicks } from "../mcp/ion-start-thread.js";
import { DEFAULT_PROJECT, loadUserConfig } from "@ion/config";
import { type EffortLevel as Effort, EV, type HarnessInfo, type IonCard } from "@ion/schema";
import { UserError } from "../api/errors.js";
import { agentOrder, byPreference } from "../adapters/registry.js";
import type { Db, EventStore } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { IonReports } from "./reports.js";
import type { ChatsPick } from "./brain.js";
import { Confirms } from "./confirms.js";
import { pickLines, picksOf } from "./turn-picks.js";
import { handoffText, tracesTo, userSources, workerRequestIssue } from "./trace.js";
import { refusedPick, type RouteWorker, signedInPick, workerAgent, workerChoice } from "./project.js";
import { type IonTurns, NO_AGENT, PER_TURN } from "./turn.js";

type Ask = (
  args: {
    projectId?: string;
    chatId?: string;
    text: string;
    harness?: string;
    model?: string;
    effort?: Effort;
    access: "auto";
  },
  opts: { by: "ion"; request?: string; title?: string; routed?: string },
) => Promise<{ chatId: string; runId: string }>;

export type IonsDeps = {
  store: EventStore;
  db: Db;
  configFile: string;
  runs: { ask: Ask };
  /** An ion's turn: a session of its own agent with ion's tools; its reply and the threads it started. */
  turns: Pick<IonTurns, "turn"> & Partial<Pick<IonTurns, "busy" | "stop">>;
  /** The agents and whether each is ready, to pick one for a project with none set. */
  agents?: () => Promise<HarnessInfo[]>;
  /** One agent, asked alone. */
  agent?: (id: string) => Promise<HarnessInfo | undefined>;
  /** Pick by usage (when it's on): a thread's agent, and why in one line; null to go on the project's. */
  route?: RouteWorker;
};

export type Thread = { chatId: string; projectId: string; reason?: string };

/**
 * The ions: ion chief, and one per project (never `default`). Each message to an ion is a turn of its own agent
 * session (IonTurns) with ion's tools: it answers, and starts threads (chats marked `by: "ion"`) for work. When a
 * thread ends, its ion says what came of it. No ion edits code. Each ion's chat is its events on "ion:<ionId>".
 */
/** Where an ion's line belongs: its turn (whose work goes above it), and your message it answers, if it's a reply. */
export type At = { turnId: string | undefined; answers?: string; notice?: boolean; questionTurn?: string };

export class Ions {
  /** ion chief's answer being made: what came of a thread it started is passed on after it, never before. */
  private chiefAnswering: Promise<void> = Promise.resolve();
  /** Threads each turn started (or is starting), for PER_TURN. */
  private readonly perTurn = new Map<string, number>();
  /** ion is stopping: nothing more is said. */
  private stopped = false;
  /** Told when an ion's turn ends and it has said its line (its queue sends the next). */
  private readonly ends: ((ionId: string) => void)[] = [];

  // ponytail: serialize selection until run.queued records the reservation; use per-agent reservations if preparation becomes slow.
  private nextThread = Promise.resolve();

  /** One-click confirms in ions' threads (security scan, 2026-11-24). */
  readonly confirms: Confirms;

  private readonly reports: IonReports;

  constructor(private readonly d: IonsDeps) {
    this.reports = new IonReports(d, {
      say: (ionId, text, card, at) => this.say(ionId, text, card, at),
      heard: (ionId, text) => this.heard(ionId, text),
      ended: (ionId) => this.ended(ionId),
      stopped: () => this.stopped,
      chiefAnswering: () => this.chiefAnswering,
      projects: () => this.projects(),
    });
    this.confirms = new Confirms({
      store: d.store,
      say: (ionId, text, card, questionTurn) =>
        this.say(ionId, text, card, {
          turnId: undefined,
          notice: !card,
          ...(questionTurn ? { questionTurn } : {}),
        }),
    });
  }

  private projects() {
    return loadUserConfig(this.d.configFile).config.projects.filter((p) => p.id !== DEFAULT_PROJECT);
  }

  /** Whether there's such an ion: ion chief, or a project's (never `default`). */
  knows(ionId: string): boolean {
    return ionId === "chief" || this.projects().some((p) => p.id === ionId);
  }

  /** Whether the ion is thinking (a turn going, or waiting for one). */
  busy(ionId: string): boolean {
    return this.d.turns.busy?.(ionId) ?? false;
  }

  chiefReviewProgress() {
    return this.reports.chiefReviewProgress();
  }

  /** Esc twice: stops the ion's turn (it says it stopped); whether one was going. */
  stopTurn(ionId: string): boolean {
    if (!this.knows(ionId)) throw new UserError(`Unknown ion: ${ionId}`);
    return this.d.turns.stop?.(ionId) ?? false;
  }

  /** `fn` hears each time one of an ion's turns ends, once its line is said. */
  onTurnEnd(fn: (ionId: string) => void): void {
    this.ends.push(fn);
  }

  private ended(ionId: string): void {
    if (!this.stopped) for (const fn of this.ends) fn(ionId);
  }

  /** ion is stopping: from now its ions say nothing (a turn ending late can't write to a closed store). */
  stop(): void {
    this.stopped = true;
  }

  /**
   * The ion's line; a turn's reply carries the turn's id (its work, kept under that id, goes above it), and a reply to
   * your message that message's id (`answers`).
   */
  private say(ionId: string, text: string, card?: IonCard, at: At = { turnId: undefined }): string | null {
    if (this.stopped) return null;
    const { turnId, answers, notice, questionTurn } = at;
    return this.d.store.append({
      chatId: `ion:${ionId}`,
      runId: turnId ?? null,
      origin: "daemon",
      type: EV.ionSaid,
      data: {
        text,
        ...(card ? { card } : {}),
        ...(answers ? { answers } : {}),
        ...(notice ? { notice } : {}),
        ...(questionTurn ? { questionTurn } : {}),
      },
    }).id;
  }

  private heard(ionId: string, text: string, picks: ThreadPicks = {}): string {
    return this.d.store.append({
      chatId: `ion:${ionId}`,
      runId: null,
      origin: "daemon",
      type: EV.ionHeard,
      data: { text, ...picksOf(picks) },
    }).id;
  }

  /**
   * Your message: a turn of the ion's agent; its reply and the threads it started are one message. Whatever goes
   * wrong, the ion answers (else "Thinking" would stay): your mistake in its words, else NO_AGENT.
   */
  async message(ionId: string, text: string, picks: ThreadPicks = {}): Promise<void> {
    if (!this.knows(ionId)) throw new UserError(`Unknown ion: ${ionId}`);
    const heardId = this.heard(ionId, text, picks);
    const answering = this.answer(ionId, text, heardId, picks);
    if (ionId === "chief") this.chiefAnswering = answering;
    await answering;
  }

  /** Your message to an ion, answered and tied to the original message in the event store. */
  private async answer(ionId: string, text: string, heardId: string, picks: ThreadPicks = {}) {
    try {
      // What you picked is said to the ion in ion's words; the judge reads only yours.
      const told = pickLines(picks);
      const message = told ? `${text}\n\n${told}` : text;
      const { reply, threads, turnId, ionLine, fallbackNotice } =
        told || picks.routineProject
          ? await this.d.turns.turn(ionId, message, { request: text, routineProject: picks.routineProject })
          : await this.d.turns.turn(ionId, message);
      // It records the message it answers: ion's summary tells its replies from its other lines (Task 4 scan).
      const opening =
        ionId === "chief" && threads.length && !ionLine
          ? delegationOpening(threads.length, text, reply)
          : reply;
      const answerId = this.say(ionId, opening, threadsCard(threads), {
        turnId,
        answers: heardId,
        notice: !!ionLine,
      });
      if (ionId === "chief" && answerId && threads.length) this.reports.wait(answerId, threads);
      if (fallbackNotice) this.say(ionId, fallbackNotice, undefined, { turnId: undefined, notice: true });
    } catch (e) {
      this.say(ionId, e instanceof UserError ? e.message : NO_AGENT, undefined, {
        turnId: undefined,
        notice: true,
      });
    } finally {
      this.ended(ionId);
    }
  }

  /**
   * At the start: a turn ion stopped mid-way (its work kept, no line carrying its id) and a message ion stopped
   * before answering get NO_AGENT now (else "Thinking" would stay). The last such turn's line answers the message.
   */
  answerUnanswered(): void {
    for (const ionId of ["chief", ...this.projects().map((p) => p.id)]) {
      const events = this.d.store.read({ chatId: `ion:${ionId}`, limit: -1 });
      const settled = new Set(
        events.filter((e) => e.type === EV.ionSaid || e.type === EV.ionTurnEnded).map((e) => e.runId),
      );
      // Only a turn's work carries a run id on an ion's chat (its steps; its reply is an ion.said).
      const open = new Set(events.flatMap((e) => (e.runId && !settled.has(e.runId) ? [e.runId] : [])));
      for (const turnId of open) this.say(ionId, NO_AGENT, undefined, { turnId, notice: true });
      const talk = events.filter((e) => e.type === EV.ionHeard || e.type === EV.ionSaid);
      if (!open.size && talk.at(-1)?.type === EV.ionHeard)
        this.say(ionId, NO_AGENT, undefined, { turnId: undefined, notice: true });
    }
  }

  /**
   * An ion's turn starts a thread (its start_thread tool): the thread's chat, or why it couldn't. `turn.request` is
   * your own message, what the judge reads as your request. From ion chief, the project's ion says the brief (ion
   * chief's words, not yours) and shows the thread's line; a project's own ion shows it with its reply. Where an ion
   * may start work is checked here too, not only by its tools.
   */
  async startThread(
    projectId: string,
    brief: string,
    turn: { ionId: string; request: string; turnId: string },
    picks: ThreadPicks = {},
  ): Promise<{ chatId: string; reason?: string } | { why: string } | { asked: string }> {
    const task = picks.selectedTask ?? handoffText(brief);
    const refused =
      this.refusal(projectId, turn.ionId, task) ??
      (await refusedPick(this.d.agent, askedOf(picks))) ??
      workerRequestIssue(
        projectId,
        task,
        { ...picks, request: turn.request },
        this.userSaid(turn.ionId, turn.request, !picks.chatId),
      );
    if (refused) return { why: refused };
    const n = (this.perTurn.get(turn.turnId) ?? 0) + 1;
    if (n > PER_TURN) return { why: "That's enough chats for one turn" };
    // A confirm counts toward the turn's threads too (PR #36 final review, 2026-11-24).
    this.counted(turn.turnId, n);
    if (picks.chatId) return this.continueWorker(picks.chatId, projectId, brief, turn);
    const avoided = await this.avoidedAsk(projectId, brief, turn, picks);
    if (avoided) return { asked: avoided };
    const chief = turn.ionId === "chief";
    const t = await this.thread(projectId, brief, { request: turn.request, ...picks });
    if ("why" in t) {
      this.counted(turn.turnId, (this.perTurn.get(turn.turnId) ?? 1) - 1);
      return t;
    }
    if (chief) {
      this.reports.started(t.chatId);
      this.say(projectId, `From ion: ${task}`, threadsCard([t]));
    }
    return { chatId: t.chatId, ...(t.reason ? { reason: t.reason } : {}) };
  }

  private async continueWorker(
    chatId: string,
    projectId: string,
    brief: string,
    turn: { ionId: string; request: string },
  ): Promise<{ chatId: string } | { why: string }> {
    if (turn.ionId !== projectId) return { why: "Ask the owning project ion to continue this chat" };
    if (!chatsView.isProjectWorker(this.d.db, chatId, projectId))
      return { why: "That worker chat is unavailable here" };
    const worker = workerAgent(this.d, chatId);
    if ("why" in worker) return worker;
    try {
      await this.d.runs.ask(
        { chatId, harness: worker.harness, text: brief, access: "auto" },
        { by: "ion", request: turn.request },
      );
      return { chatId };
    } catch (error) {
      if (error instanceof UserError) return { why: error.message };
      throw error;
    }
  }

  checkRoutineBrief(ionId: string, projectId: string, request: string, brief: string): string | null {
    return (
      this.refusal(projectId, ionId, brief) ??
      (tracesTo(brief, this.userSaid(ionId, request)) ? null : "Ask the user to confirm this work first.")
    );
  }

  private userSaid(ionId: string, request: string, includeEarlier = true): string[] {
    return userSources(this.d.store.read({ chatId: `ion:${ionId}` }), request, includeEarlier);
  }

  /**
   * A chat asked to run on an agent you marked "Avoid unless I ask" (security scan, 2026-11-24: the pick comes from
   * the ion's model): a one-click confirm in the ion's thread instead, which starts it on your Run. The question, or
   * null when the agent isn't avoided.
   */
  private async avoidedAsk(
    projectId: string,
    brief: string,
    turn: { ionId: string; request: string },
    picks: ThreadPicks,
  ): Promise<string | null> {
    const avoid = loadUserConfig(this.d.configFile).config.agents ?? {};
    const id = picks.harness ?? (await this.onlyAvoided(projectId, brief, avoid));
    if (!id || !avoid[id]?.avoid) return null;
    const label = (await this.d.agent?.(id).catch(() => undefined))?.label ?? id;
    const question = `Run this chat on ${label}? You marked it Avoid`;
    this.confirms.ask(turn.ionId, {
      question,
      yes: "Run",
      act: async () => {
        const t = await this.thread(projectId, brief, { request: turn.request, ...picks, harness: id });
        return "why" in t ? t.why : `Started on ${label}.`;
      },
    });
    return question;
  }

  /**
   * With nothing picked, the agent a chat would need when every ready one is avoided (PR #36 final review,
   * 2026-11-24): the first such in your order; null when Automatic (or the project's usual one) finds another.
   */
  private async onlyAvoided(
    projectId: string,
    text: string,
    avoid: Record<string, { avoid?: boolean } | undefined>,
  ): Promise<string | null> {
    const { pick } = await workerChoice(this.d, projectId, { asked: {} }, text);
    if (pick.harness) return null;
    const ready = ((await this.d.agents?.().catch(() => [])) ?? []).filter((h) => h.installed && h.signedIn);
    if (ready.some((h) => !avoid[h.id]?.avoid)) return null;
    const order = agentOrder(loadUserConfig(this.d.configFile).config.routing.order);
    const ids = byPreference(
      ready.map((h) => h.id),
      order,
    );
    return ids.find((id) => avoid[id]?.avoid) ?? null;
  }

  /** Why an ion may not start work in a project: `default`, one ion doesn't know, kept from ion chief, not its own. */
  private refusal(projectId: string, ionId: string, brief = ""): string | null {
    const p = this.projects().find((x) => x.id === projectId);
    if (!p) return `No project ${projectId}`;
    if (ionId === "chief" ? p.shareWithIon === false : ionId !== projectId)
      return `Not one of your projects: ${projectId}`;
    // What waits on your answer is answered where it waits, never started again (Plan 26 eval finding, 2026-11-30).
    return waitingWhy(this.d.db, projectId, brief);
  }

  /** Notes a turn's thread count; only the latest turns are kept (a turn is over in minutes). */
  private counted(turnId: string, n: number): void {
    this.perTurn.delete(turnId);
    this.perTurn.set(turnId, n);
    if (this.perTurn.size > 100) this.perTurn.delete(this.perTurn.keys().next().value!);
  }

  /**
   * A routine's time or event came (or you ran it now): its thread, titled by its name and briefed with its text (your own
   * words, so the judge reads them as your request), at its effort. It starts directly: no turn, nothing to decide.
   */
  async routine(
    projectId: string,
    r: { name: string; text: string; request?: string; effort?: Effort },
    by: "schedule" | "event" | "you",
  ): Promise<Thread | { why: string }> {
    const t = await this.thread(projectId, r.text, {
      request: r.request ?? r.text,
      title: r.name,
      effort: r.effort,
    });
    const notice = { turnId: undefined, notice: true };
    if ("why" in t) this.say(projectId, `${r.name} didn't start: ${t.why}`, undefined, notice);
    else {
      const when = { you: "", schedule: " on schedule", event: " after a chat ended" }[by];
      this.say(projectId, `${r.name} started${when}.`, threadsCard([t]), notice);
    }
    return t;
  }

  /**
   * Starts a thread in the project: the thread, or why it couldn't. `o.request` is what the judge treats as your
   * request: your own message, never a brief an ion's agent wrote. `o.title`: the thread's title; `o.effort`: its
   * effort, over the project's; `o.harness`/`model`: what you asked this chat to run on (checked first).
   */
  private thread(projectId: string, text: string, o: Parameters<Ions["startWork"]>[2] = {}) {
    const next = this.nextThread.then(() => this.startWork(projectId, text, o));
    this.nextThread = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async startWork(
    projectId: string,
    text: string,
    o: { request?: string; title?: string; effort?: Effort } & ThreadPicks = {},
  ): Promise<Thread | { why: string }> {
    const asked = askedOf(o);
    const choice = await workerChoice(this.d, projectId, { asked, ...effortOf(o) }, text);
    if (choice.blocked) return { why: choice.blocked };
    const { pick, route } = await signedInPick(choice, this.d);
    try {
      // ion's threads always run in Auto: every action an agent takes there still goes through ion's checks.
      const args = { ...{ projectId, text, ...pick }, ...namedPicks(o), access: "auto" as const };
      const opts = {
        ...{ by: "ion" as const, ...(o.request ? { request: o.request } : {}) },
        ...(route ? { routed: route.reason } : {}),
      };
      const { chatId } = await this.d.runs.ask(args, o.title ? { ...opts, title: o.title } : opts);
      return { chatId, projectId, ...(route ? { reason: route.reason } : {}) };
    } catch (e) {
      if (e instanceof UserError) return { why: e.message };
      throw e;
    }
  }

  watch(): void {
    this.reports.watch();
  }

  reportEnd(chatId: string, status: string): void {
    this.reports.reportEnd(chatId, status);
  }

  scheduledReport(ionId: string, topic: string) {
    return this.reports.scheduledReport(ionId, topic);
  }

  writeBriefing(facts: string) {
    return this.reports.writeBriefing(facts);
  }

  answerClarification(id: string, text: string) {
    return this.reports.answerClarification(id, text);
  }

  readonly verifyFromProject = async (request: Parameters<IonReports["verify"]>[0], authorized: boolean) => {
    if (!authorized) throw new UserError("Project contact requires a direct user request.");
    return this.reports.verify(request, true);
  };

  verify(...args: Parameters<IonReports["verify"]>) {
    return this.reports.verify(...args);
  }
}

function delegationOpening(count: number, request: string, reply: string) {
  // A mixed request can have an immediate answer as well as a pending review.
  if (request.includes("?") && reply.trim()) return reply;
  const chats = count === 1 ? "one chat" : `${count} chats`;
  return `I started ${chats}. I’ll review the project reports when they’re ready.`;
}

/** What you asked an ion to run this chat on (only what was given). */
const askedOf = (o: ThreadPicks): ChatsPick => ({
  ...(o.harness ? { harness: o.harness } : {}),
  ...(o.model ? { model: o.model } : {}),
});
const effortOf = (o: { effort?: Effort }) => (o.effort ? { effort: o.effort } : {});
/** The skills and connections picked for a thread (only the ones given). */
const namedPicks = (o: ThreadPicks) => ({
  ...(o.skills?.length ? { skills: o.skills } : {}),
  ...(o.mentions?.length ? { mentions: o.mentions } : {}),
});

/** The threads a reply carries, as its card (none when it started none). */
function threadsCard(threads: Thread[]): IonCard | undefined {
  return threads.length ? { kind: "threads", threads } : undefined;
}
