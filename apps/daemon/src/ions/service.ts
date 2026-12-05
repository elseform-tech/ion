import { goesOn } from "../runs/recover.js";
import { waitingWhy } from "./answer.js";
import type { ThreadPicks } from "../mcp/ion-start-thread.js";
import { DEFAULT_PROJECT, loadUserConfig } from "@ion/config";
import { type EffortLevel as Effort, EV, type HarnessInfo, type IonCard } from "@ion/schema";
import { UserError } from "../api/errors.js";
import { agentOrder, byPreference } from "../adapters/registry.js";
import type { Db, EventStore } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { needsView } from "../views/needs.js";
import { queueView } from "../views/queue.js";
import type { ChatsPick } from "./brain.js";
import { Confirms } from "./confirms.js";
import { pickLines, picksOf } from "./turn-picks.js";
import { tracesTo } from "./trace.js";
import { refusedPick, type RouteWorker, signedInPick, workerChoice } from "./project.js";
import { capReport, plainReport, reportPrompt, scheduledReportPrompt } from "./report-text.js";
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

/** A title without its closing stops or spaces ("Fix the cart." → "Fix the cart"), to quote it in a sentence. */
function trimEnd(title: string): string {
  let end = title.length;
  while (end > 0 && ".!?… ".includes(title[end - 1]!)) end--;
  return title.slice(0, end);
}

/** The user's recent messages a brief may trace to. */
const USER_SAID = 3;
/** A reply that accepts what the ion offered. */
const ACCEPTS = /^(yes|yep|yeah|ok|okay|sure|go ahead|do it|start it)[.!]?$/i;
/**
 * Why a brief that doesn't trace to the user's words didn't start yet (final review, 2026-11-28): never "the user
 * didn't ask" (it may be their request in other words); the ion checks with them, and their yes then traces.
 */
const checkFirst = (projectId: string, brief: string) =>
  `Not started yet: check with the user first. Ask them in one plain question whether to start this in ${projectId}: "${brief.trim().slice(0, 200)}". Start it once they say yes.`;
/** A reply this short, after a run that went well and changed nothing, is said as it is (no report turn). */
const PLAIN_MAX = 300;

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

type Thread = { chatId: string; projectId: string; reason?: string };

/**
 * The ions: ion chief, and one per project (never `default`). Each message to an ion is a turn of its own agent
 * session (IonTurns) with ion's tools: it answers, and starts threads (chats marked `by: "ion"`) for work. When a
 * thread ends, its ion says what came of it. No ion edits code. Each ion's chat is its events on "ion:<ionId>".
 */
/** Where an ion's line belongs: its turn (whose work goes above it), and your message it answers, if it's a reply. */
type At = { turnId: string | undefined; answers?: string };

export class Ions {
  /** Threads ion chief started while ion runs (its card is said only when its turn ends, maybe after the thread). */
  private readonly fromChief = new Set<string>();
  /** ion chief's answer being made: what came of a thread it started is passed on after it, never before. */
  private chiefAnswering: Promise<void> = Promise.resolve();
  /** Threads each turn started (or is starting), for PER_TURN. */
  private readonly perTurn = new Map<string, number>();
  /**
   * Each message of yours, by its event id, with the ion's own reply to it (the reply's event id): the only line that
   * can be an offer you accept (security review, 2026-11-28: by position, a report could stand in for it).
   */
  private readonly replies = new Map<string, string>();
  /** Outcomes already reported ("<chat>:<run>"): each is reported once. */
  private readonly reported = new Set<string>();
  /** ion is stopping: nothing more is said. */
  private stopped = false;
  /** Told when an ion's turn ends and it has said its line (its queue sends the next). */
  private readonly ends: ((ionId: string) => void)[] = [];

  // ponytail: serialize selection until run.queued records the reservation; use per-agent reservations if preparation becomes slow.
  private nextThread = Promise.resolve();

  /** One-click confirms in ions' threads (security scan, 2026-11-24). */
  readonly confirms: Confirms;

  constructor(private readonly d: IonsDeps) {
    this.confirms = new Confirms({ store: d.store, say: (ionId, text, card) => this.say(ionId, text, card) });
  }

  private projects(): { id: string; harness?: string; shareWithIon?: boolean }[] {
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
    const { turnId, answers } = at;
    return this.d.store.append({
      chatId: `ion:${ionId}`,
      runId: turnId ?? null,
      origin: "daemon",
      type: EV.ionSaid,
      data: { text, ...(card ? { card } : {}), ...(answers ? { answers } : {}) },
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
    const answering = this.answer(ionId, text, heardId, picks).then((replyId) =>
      this.replied(heardId, replyId),
    );
    if (ionId === "chief") this.chiefAnswering = answering;
    await answering;
  }

  /** The ion's line answering your message, by your message (only the latest are kept: an offer is answered soon). */
  private replied(heardId: string, replyId: string | null): void {
    if (!replyId) return;
    this.replies.set(heardId, replyId);
    if (this.replies.size > 200) this.replies.delete(this.replies.keys().next().value!);
  }

  /** Your message to an ion, answered: the ion's reply line (its event id), or null when it said none of its own. */
  private async answer(ionId: string, text: string, heardId: string, picks: ThreadPicks = {}) {
    try {
      // What you picked is said to the ion in ion's words; the judge reads only yours.
      const told = pickLines(picks);
      const message = told ? `${text}\n\n${told}` : text;
      const { reply, threads, turnId } =
        told || picks.routineProject
          ? await this.d.turns.turn(ionId, message, { request: text, routineProject: picks.routineProject })
          : await this.d.turns.turn(ionId, message);
      // It records the message it answers: ion's summary tells its replies from its other lines (Task 4 scan).
      return this.say(ionId, reply, threadsCard(threads), { turnId, answers: heardId });
    } catch (e) {
      this.say(ionId, e instanceof UserError ? e.message : NO_AGENT);
      return null;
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
      const events = this.d.store.read({ chatId: `ion:${ionId}` });
      const replied = new Set(events.filter((e) => e.type === EV.ionSaid).map((e) => e.runId));
      // Only a turn's work carries a run id on an ion's chat (its steps; its reply is an ion.said).
      const open = new Set(events.flatMap((e) => (e.runId && !replied.has(e.runId) ? [e.runId] : [])));
      for (const turnId of open) this.say(ionId, NO_AGENT, undefined, { turnId });
      const talk = events.filter((e) => e.type === EV.ionHeard || e.type === EV.ionSaid);
      if (!open.size && talk.at(-1)?.type === EV.ionHeard) this.say(ionId, NO_AGENT);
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
    const refused =
      this.refusal(projectId, turn.ionId, brief) ?? (await refusedPick(this.d.agent, askedOf(picks)));
    if (refused) return { why: refused };
    // Only the user asks for work (Plan 23 Task 4): a brief that traces to nothing they said came from content.
    if (!tracesTo(brief, this.userSaid(turn.ionId, turn.request)))
      return { why: checkFirst(projectId, brief) };
    const n = (this.perTurn.get(turn.turnId) ?? 0) + 1;
    if (n > PER_TURN) return { why: "That's enough chats for one turn" };
    // A confirm counts toward the turn's threads too (PR #36 final review, 2026-11-24).
    this.counted(turn.turnId, n);
    if (picks.chatId) return this.continueWorker(picks.chatId, projectId, brief, turn);
    const avoided = await this.avoidedAsk(projectId, brief, turn, picks);
    if (avoided) return { asked: avoided };
    const chief = turn.ionId === "chief";
    if (chief) this.say(projectId, `From ion: ${brief.trim()}`);
    const t = await this.thread(projectId, brief, { request: turn.request, ...picks });
    if ("why" in t) {
      this.counted(turn.turnId, (this.perTurn.get(turn.turnId) ?? 1) - 1);
      return t;
    }
    if (chief) {
      this.fromChief.add(t.chatId);
      this.say(projectId, "On it.", threadsCard([t]));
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
    if (!tracesTo(brief, [turn.request])) return { why: "Check with the user before continuing that work" };
    const worker = this.workerAgent(chatId);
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

  private workerAgent(chatId: string): { harness: string } | { why: string } {
    if (needsView.open(this.d.db, chatId, true).length || queueView.waiting(this.d.db, { chatId }).length)
      return { why: "This chat has a question or message waiting. Handle it there first." };
    const started = this.d.store.read({ chatId, types: [EV.runStarted], newest: true, limit: 1 })[0];
    const harness = (started?.data as { harness?: string } | undefined)?.harness;
    if (!harness) return { why: "That worker hasn't started yet" };
    if (loadUserConfig(this.d.configFile).config.agents?.[harness]?.avoid)
      return { why: "The worker's agent is marked Avoid. Open its chat to choose an agent." };
    return { harness };
  }

  checkRoutineBrief(ionId: string, projectId: string, request: string, brief: string): string | null {
    return (
      this.refusal(projectId, ionId, brief) ??
      (tracesTo(brief, this.userSaid(ionId, request)) ? null : "Ask the user to confirm this work first.")
    );
  }

  /**
   * What the user said to this ion lately: this message, their last few, and the ion's reply to their previous message
   * when this one accepts it (a "yes" to what it offered). Never a thread's report, chief's brief line, chat output,
   * tool results or file and memory text: only the ion's first line after a message of the user's can be an offer.
   */
  private userSaid(ionId: string, request: string): string[] {
    const events = this.d.store.read({ chatId: `ion:${ionId}` });
    const text = (e: { data: unknown }) => String((e.data as { text?: unknown }).text ?? "");
    const heard = events.filter((e) => e.type === EV.ionHeard);
    const said = [request, ...heard.slice(-USER_SAID).map(text)];
    const [before, last] = [heard.at(-2), heard.at(-1)];
    if (!before || !last || text(last) !== request || !ACCEPTS.test(request.trim())) return said;
    const offerId = this.replies.get(before.id);
    const offer = events.find((e) => e.id === offerId && !(e.data as { card?: unknown }).card);
    return offer ? [...said, text(offer)] : said;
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
    if ("why" in t) this.say(projectId, `${r.name} didn't start: ${t.why}`);
    else {
      const line = { you: "On it.", schedule: "On schedule.", event: "Started after a chat ended." }[by];
      this.say(projectId, line, threadsCard([t]));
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

  /** When one of an ion's threads ends, its ion tells you what came of it, in its own words. */
  watch(): void {
    this.d.store.onAppend((e) => {
      if (e.type !== EV.runFinished || !e.chatId) return;
      const chat = chatsView.list(this.d.db).find((c) => c.chatId === e.chatId);
      if (chat?.by !== "ion" || !chat.projectId) return;
      const status = (e.data as { status: string }).status;
      // On its agent's limit (final review, 2026-11-23) or broken (Plan 26 Task 3g), it goes on: the run after reports.
      if (goesOn(this.d, { chatId: e.chatId, runId: e.runId ?? "", status })) return;
      // Once per outcome, and not while a follow-up waits for the chat (PR #36 final review, 2026-11-24: cost).
      const outcome = `${e.chatId}:${e.runId ?? ""}`;
      if (this.reported.has(outcome) || queueView.waiting(this.d.db, { chatId: e.chatId }).length) return;
      this.reported.add(outcome);
      // The report takes a turn; one that ends after ion stopped is dropped, never an error. It starts once every
      // listener has heard the thread's end: a plain one said here came first to those after ion (Plan 24 live check,
      // 2026-11-29: the app and the evals saw the report before the thread ended).
      const projectId = chat.projectId;
      queueMicrotask(() => void this.report(projectId, chat, status).catch(() => {}));
    });
  }

  /** A thread no other agent could take on (Plan 26 Task 3g): its ion says how it ended. */
  reportEnd(chatId: string, status: string): void {
    const chat = chatsView.list(this.d.db).find((c) => c.chatId === chatId);
    if (chat?.projectId) void this.report(chat.projectId, chat, status).catch(() => {});
  }

  /** A user-scheduled summary uses the same read-only turn as an ion's report on a finished chat. */
  async scheduledReport(ionId: string, topic: string): Promise<{ why?: string }> {
    const r = await this.d.turns
      .turn(ionId, scheduledReportPrompt(topic), { noThreads: true })
      .catch(() => null);
    const text = r?.reply.trim() && !r.ionLine ? capReport(r.reply) : "";
    const why = text ? undefined : "Couldn't write the scheduled report";
    this.say(ionId, why ? `${why}: ${topic}` : `Report: ${topic}\n\n${text}`, undefined, {
      turnId: r?.turnId,
    });
    this.ended(ionId);
    return why ? { why } : {};
  }

  /**
   * A turn of the project's ion says what came of the thread (it reads the thread with its tools); without its
   * agent, the thread agent's own reply. You asked ion chief: it passes its project ion's words on, under the
   * thread's line in its chat (repeated, not a turn of its own: the same words, no second session).
   */
  private async report(projectId: string, chat: { chatId: string; title: string }, status: string) {
    const title = trimEnd(chat.title);
    const reply = this.lastReply(chat.chatId);
    const changed = this.changedFiles(chat.chatId);
    // Little to say (it went well, changed nothing, said it briefly): the agent's own words, with no model.
    if (status === "done" && !changed.length && reply.trim().length <= PLAIN_MAX)
      return this.reported_(projectId, chat.chatId, plainReport(title, status, reply));
    // A report starts no threads: nothing in it is your request.
    const r = await this.d.turns
      .turn(projectId, reportPrompt(chat, { status, reply, changed }), { noThreads: true })
      .catch(() => null);
    // A report that was stopped (or found no agent, or ran too long) is the agent's own reply instead.
    const failed = !r || !!r.ionLine;
    const text = failed ? plainReport(title, status, reply) : capReport(r.reply);
    await this.reported_(projectId, chat.chatId, text, r?.turnId);
  }

  /** Says the report in its ion's chat, and in ion chief's when ion chief started the thread. */
  private async reported_(projectId: string, chatId: string, text: string, turnId?: string): Promise<void> {
    this.say(projectId, text, undefined, { turnId });
    this.ended(projectId);
    if (!this.chiefStarted(chatId)) return;
    await this.chiefAnswering;
    this.say("chief", text);
  }

  /** Whether ion chief started this thread (while ion runs, or a threads card of its names it). */
  private chiefStarted(chatId: string): boolean {
    if (this.fromChief.has(chatId)) return true;
    return this.d.store.read({ chatId: "ion:chief" }).some((e) => {
      const card = e.type === EV.ionSaid ? (e.data as { card?: IonCard }).card : undefined;
      return card?.kind === "threads" && card.threads.some((t) => t.chatId === chatId);
    });
  }

  /** The files a chat's runs changed, each once. */
  private changedFiles(chatId: string): string[] {
    const paths = this.d.store
      .read({ chatId })
      .filter((x) => x.type === EV.fileChanged)
      .map((x) => String((x.data as { path?: unknown }).path ?? ""));
    return [...new Set(paths)].filter(Boolean);
  }

  /** The agent's last whole message in a chat ("" when it said nothing). */
  private lastReply(chatId: string): string {
    const e = this.d.store
      .read({ chatId })
      .findLast((x) => x.type === EV.messageCompleted && x.origin === "adapter");
    return e ? String((e.data as { text?: unknown }).text ?? "") : "";
  }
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
