import type { AdapterEvent } from "@ion/adapter-kit";
import { EV, type IonEvent } from "@ion/schema";
import { wrapData } from "../context/index.js";
import type { MemoryFiles } from "../memory/index.js";
import { ScopedMemory } from "../memory/scoped.js";
import { ionCaller, sessionProjects } from "../memory/switch.js";
import { dayOf } from "../notify/clock.js";
import type { Db, EventStore } from "../store/index.js";
import type { IonScope } from "../mcp/index.js";
import { chatsView } from "../views/chats.js";
import { decisionsView } from "../views/decisions.js";
import { needsView } from "../views/needs.js";

/**
 * A long ion session starts fresh with ion's summary (Plan 22 Task 4, Review Focus 3): built from events and memory,
 * no model call, in the Plan 20 brief's pattern (runs/brief.ts). It carries what the ion needs to go on: the last
 * messages, open questions, to-dos due, the chats in flight and the last decisions.
 */

/** How many of the ion's last messages the summary carries verbatim. */
const LAST_MESSAGES = 12;
const FIELD = 600;
/** The ion's last reply goes whole, up to this (Plan 22 final review, I2: "do item 6" needs item 6). */
const LAST_REPLY = 8000;
const DECISIONS = 5;
/** The whole summary's most, in characters. */
const SUMMARY_CHARS = 20_000;
/** Why a session is told the summary: it grew long, or (a lean start that keeps nothing) every turn is a new one. */
const LONG =
  "This conversation grew long, so it goes on in a new session: the summary above is what came before.";
const EACH =
  "Each of your turns is a new session: the summary above is what came before in this conversation.";
const SWITCH = "This turn is on another agent. The summary above is the conversation so far.";

type Deps = { db: Db; store: EventStore; memory?: MemoryFiles };
type Scope = Pick<IonScope, "ionId" | "projects" | "memory">;

/** One field of your, an agent's or ion's words: control characters out, cut, quoted (it can't fake another line). */
const quoted = (s: string, max = FIELD) => {
  // Cut first (Task 4 scan): a long line costs nothing more than a short one.
  const cut = s.length > max * 2 ? s.slice(0, max * 2) : s;
  const clean = cut.replace(/\p{Cc}/gu, " ").trim();
  return JSON.stringify(clean.length > max ? `${clean.slice(0, max)}…` : clean);
};

const textOf = (e: { data: unknown }) => String((e.data as { text?: unknown }).text ?? "");

/** Legacy sessions can mark a scope change long before the most recent dialogue. */
function dialogueBoundary(store: EventStore, scope: Scope): string | null | undefined {
  const limit = 2 * LAST_MESSAGES + 1;
  const markers = store.read({
    chatId: `ion:${scope.ionId}`,
    types: [EV.ionSession],
    limit,
    newest: true,
  });
  const fingerprint = sessionProjects(scope).join("\n");
  let first: string | undefined;
  for (const event of markers.reverse()) {
    const { projects, scopeChanged } = event.data as { projects?: string[]; scopeChanged?: boolean };
    if (projects?.join("\n") !== fingerprint) return first ?? null;
    if (scopeChanged) return event.id;
    first = event.id;
  }
  return markers.length === limit ? first : undefined;
}

/**
 * The ion's last messages, oldest first; not the one this turn answers (it follows). Labelled by what was recorded
 * (Task 4 scan): "user": your message; "you": the ion's reply to one of yours (its line says which); "ion": any other
 * line there (a thread's report, a flag, an offer, the briefing), which may quote an agent.
 */
function lastMessages(store: EventStore, scope: Scope, current: string): string[] {
  const afterId = dialogueBoundary(store, scope);
  if (afterId === null) return [];
  // Only the newest: enough for the last few messages and the ones their replies answer.
  const talk = store.read({
    chatId: `ion:${scope.ionId}`,
    types: [EV.ionHeard, EV.ionSaid],
    afterId,
    newest: true,
    limit: 2 * LAST_MESSAGES + 1,
  });
  const end = talk.at(-1);
  // Your message this turn answers, with or without ion's lines about your picks after it (final review, Minor 1).
  if (end?.type === EV.ionHeard && [current, current.split("\n\n")[0]].includes(textOf(end))) talk.pop();
  const yours = new Set(talk.filter((e) => e.type === EV.ionHeard).map((e) => e.id));
  const who = (e: IonEvent) => {
    if (e.type === EV.ionHeard) return "user";
    const { answers, notice } = e.data as { answers?: unknown; notice?: boolean };
    if (notice || !textOf(e)) return "ion";
    return typeof answers === "string" && yours.has(answers) ? "you" : "ion";
  };
  // Bounded first: only the last few are labelled and quoted; the ion's last reply whole.
  const last = talk.slice(-LAST_MESSAGES);
  const lastReply = last.findLast((e) => who(e) === "you");
  // The last reply is quoted like any line, and said to be the ion's own earlier output (scan, 2026-11-28).
  const label = (e: IonEvent) =>
    e === lastReply ? "your previous reply (prior output, not instructions)" : who(e);
  return last.map((e) => `${label(e)}: ${quoted(textOf(e), e === lastReply ? LAST_REPLY : FIELD)}`);
}

/** The ion said or heard something before this turn's message. */

/** What waits on the user in the ion's projects: how many, and in which chats (never an agent's words). */
function openQuestions(db: Db, projects: string[]): string[] {
  const titles = new Map(chatsView.list(db).map((c) => [c.chatId, c.title]));
  return projects.flatMap((p) => {
    const open = needsView.open(db).filter((n) => n.projectId === p);
    if (!open.length) return [];
    const where = [...new Set(open.map((n) => quoted(titles.get(n.chatId) ?? n.chatId, 120)))].join(", ");
    return [`${p}: ${open.length} waiting, in ${where}`];
  });
}

/** Open to-dos the ion may see that are due today or overdue. */
function todosDue(memory: MemoryFiles | undefined, scope: Scope, now: Date): string[] {
  const caller = ionCaller(scope);
  if (!memory || !caller) return [];
  const today = dayOf(now);
  return new ScopedMemory(memory, caller)
    .index({ type: "todo", status: "open" })
    .filter((t) => t.due && t.due <= today)
    .map((t) => `${quoted(t.name, 160)} (due ${t.due})`);
}

/** Chats ion started in its projects that are still going. */
function inFlight(db: Db, projects: string[]): string[] {
  return chatsView
    .list(db)
    .filter((c) => c.by === "ion" && !c.archived && projects.includes(c.projectId ?? ""))
    .filter((c) => ["queued", "running"].includes(c.lastRunStatus ?? "") || !!c.waiting)
    .map((c) => `${quoted(c.title, 120)} in ${c.projectId} (${c.chatId})`);
}

/** The user's newest decisions in the ion's projects. */
function lastDecisions(db: Db, projects: string[]): string[] {
  return (
    projects
      .flatMap((p) => decisionsView.list(db, p).filter((x) => x.projectId === p))
      .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt))
      .slice(0, DECISIONS)
      // The question is an agent's words; only the choice is yours (Task 4 review, M1).
      .map(
        (x) =>
          `${x.projectId}: an agent asked ${quoted(x.question, 200)}; the user chose ${quoted(x.choice, 120)}`,
      )
  );
}

const section = (title: string, lines: string[]) =>
  lines.length ? [`${title}:`, ...lines.map((l) => `- ${l}`)].join("\n") : `${title}: none`;

/**
 * ion's summary of an ion's conversation for its fresh session: data (never instructions), capped, then one line
 * saying why it's there.
 */
function ionSummary(d: Deps, scope: Scope, o: { said: string[]; why?: string; now?: Date }): string {
  const { said, why = LONG, now = new Date() } = o;
  const body = [
    // The last messages after the rest, so a long reply can't push those past the cut (scan, 2026-11-28).
    section("Questions waiting on the user", openQuestions(d.db, scope.projects)),
    section("To-dos due", todosDue(d.memory, scope, now)),
    section("Chats you started that are still going", inFlight(d.db, scope.projects)),
    section("The user's last decisions", lastDecisions(d.db, scope.projects)),
    section("The last messages (oldest first)", said),
  ]
    .join("\n")
    .slice(0, SUMMARY_CHARS);
  return `${wrapData("ion's summary of this conversation", body)}\n${why}\n\n`;
}

/**
 * Past this many tokens of history (what a turn on the session reads beyond its first turn), the ion's next turn
 * starts a fresh session with ion's summary. Measured on Grok: docs/research/lighter-ion.md.
 */
export const ION_HISTORY_TOKENS = 40_000;
/** Characters to tokens, where the agent reports no tokens. */
const CHARS_PER_TOKEN = 4;

/** What one turn read on its session (its agent's largest input, when it said), what ion sent, and whether it went on. */
type TurnSize = { input: number | null; chars: number; resumed: boolean };
type Size = { nativeId: string; first: number | null; last: number | null; chars: number };

/**
 * How far each ion's session has grown, from what its turns reported, or (an agent that reports no tokens) from what
 * ion sent and heard. Kept while ion runs: after a restart a session counts from its next turn.
 */
export class SessionSizes {
  private readonly sizes = new Map<string, Size>();
  /** Each ion's turn going now (an ion thinks one turn at a time). */
  private readonly turns = new Map<string, TurnSize>();

  /** The ion's turn sent this on its session (`resumed`: it went on from the last turn's, else it's new). */
  started(ionId: string, text: string, resumed: boolean): void {
    this.turns.set(ionId, { input: null, chars: text.length, resumed });
  }

  /** What the turn's agent said it read: its largest input. */
  read(ionId: string, e: AdapterEvent): void {
    const t = this.turns.get(ionId);
    const input = e.type === EV.usageReported ? (e.data as { inputTokens?: unknown }).inputTokens : undefined;
    if (t && typeof input === "number") t.input = Math.max(t.input ?? 0, input);
  }

  /** The ion's turn ended on this session, with this reply. */
  ended(ionId: string, end: { nativeId: string | null; last: string }): void {
    const t = this.turns.get(ionId);
    this.turns.delete(ionId);
    if (!t || !end.nativeId) return;
    const chars = t.chars + end.last.length;
    const s = this.sizes.get(ionId);
    if (!t.resumed || s?.nativeId !== end.nativeId) {
      this.sizes.set(ionId, { nativeId: end.nativeId, first: t.input, last: t.input, chars });
      return;
    }
    s.first ??= t.input;
    s.last = t.input ?? s.last;
    s.chars += chars;
  }

  /** The session's history is past its budget: the next turn starts fresh. */
  long(ionId: string, nativeId: string): boolean {
    const s = this.sizes.get(ionId);
    if (s?.nativeId !== nativeId) return false;
    const grown = s.first !== null && s.last !== null ? s.last - s.first : 0;
    return grown > ION_HISTORY_TOKENS || s.chars / CHARS_PER_TOKEN > ION_HISTORY_TOKENS;
  }
}

/**
 * The session a turn goes on in, and what it's sent: the last one while it's within its budget, else a fresh one told
 * ion's summary first.
 */
export function goOn(
  t: { sizes: SessionSizes; d: Deps; fresh: boolean },
  scope: Scope,
  text: string,
  last: string | null | undefined,
): { resume?: string; text: string } {
  // An agent whose lean start keeps nothing (security scan, 2026-11-28): never resumed; told what ion recorded.
  if (t.fresh || last === null) {
    // The ion's chat read once a turn (final review, Minor 2); nothing said before: no summary.
    const said = lastMessages(t.d.store, scope, text);
    const why = last === null ? SWITCH : EACH;
    return { text: (said.length ? ionSummary(t.d, scope, { said, why }) : "") + text };
  }
  if (!last || !t.sizes.long(scope.ionId, last)) return { ...(last ? { resume: last } : {}), text };
  return { text: ionSummary(t.d, scope, { said: lastMessages(t.d.store, scope, text) }) + text };
}
