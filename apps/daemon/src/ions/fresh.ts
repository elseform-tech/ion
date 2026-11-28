import { EV } from "@ion/schema";
import { wrapData } from "../context/index.js";
import type { MemoryFiles } from "../memory/index.js";
import { ScopedMemory } from "../memory/scoped.js";
import { ionCaller } from "../memory/switch.js";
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
const LAST_MESSAGES = 6;
const FIELD = 600;
const DECISIONS = 5;
/** The whole summary's most, in characters. */
const SUMMARY_CHARS = 8000;

type Deps = { db: Db; store: EventStore; memory?: MemoryFiles };
type Scope = Pick<IonScope, "ionId" | "projects" | "memory">;

/** One field of your, an agent's or ion's words: control characters out, cut, quoted (it can't fake another line). */
const quoted = (s: string, max = FIELD) => {
  const clean = s.replace(/\p{Cc}/gu, " ").trim();
  return JSON.stringify(clean.length > max ? `${clean.slice(0, max)}…` : clean);
};

const textOf = (e: { data: unknown }) => String((e.data as { text?: unknown }).text ?? "");

/** The ion's last messages, yours and its own, oldest first; not the one this turn answers (it follows). */
function lastMessages(store: EventStore, ionId: string, current: string): string[] {
  const talk = store.read({ chatId: `ion:${ionId}`, types: [EV.ionHeard, EV.ionSaid] });
  const end = talk.at(-1);
  if (end?.type === EV.ionHeard && textOf(end) === current) talk.pop();
  return talk
    .slice(-LAST_MESSAGES)
    .map((e) => `${e.type === EV.ionHeard ? "user" : "you"}: ${quoted(textOf(e))}`);
}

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
  return projects
    .flatMap((p) => decisionsView.list(db, p).filter((x) => x.projectId === p))
    .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt))
    .slice(0, DECISIONS)
    .map((x) => `${x.projectId}: ${quoted(x.question, 200)} → ${quoted(x.choice, 120)}`);
}

const section = (title: string, lines: string[]) =>
  lines.length ? [`${title}:`, ...lines.map((l) => `- ${l}`)].join("\n") : `${title}: none`;

/**
 * ion's summary of an ion's conversation for its fresh session: data (never instructions), capped, then one line
 * saying why it's there.
 */
export function ionSummary(d: Deps, scope: Scope, current: string, now = new Date()): string {
  const body = [
    section("The last messages (oldest first)", lastMessages(d.store, scope.ionId, current)),
    section("Questions waiting on the user", openQuestions(d.db, scope.projects)),
    section("To-dos due", todosDue(d.memory, scope, now)),
    section("Chats you started that are still going", inFlight(d.db, scope.projects)),
    section("The user's last decisions", lastDecisions(d.db, scope.projects)),
  ]
    .join("\n")
    .slice(0, SUMMARY_CHARS);
  const why =
    "This conversation grew long, so it goes on in a new session: the summary above is what came before.";
  return `${wrapData("ion's summary of this conversation", body)}\n${why}\n\n`;
}

/**
 * Past this many tokens of history (what a turn on the session reads beyond its first turn), the ion's next turn
 * starts a fresh session with ion's summary. Measured on Grok: docs/research/lighter-ion.md.
 */
export const ION_HISTORY_TOKENS = 40_000;
/** Characters to tokens, where the agent reports no tokens. */
const CHARS_PER_TOKEN = 4;

/** What one turn on a session read (its agent's largest input, when it said) and what ion sent and heard in it. */
export type TurnSize = { input: number | null; chars: number };
type Size = { nativeId: string; first: number | null; last: number | null; chars: number };

/**
 * How far each ion's session has grown, from what its turns reported, or (an agent that reports no tokens) from what
 * ion sent and heard. Kept while ion runs: after a restart a session counts from its next turn.
 */
export class SessionSizes {
  private readonly sizes = new Map<string, Size>();

  /** A turn ended on this session (`resumed`: it went on from the last turn's, else it's new). */
  note(ionId: string, nativeId: string, t: TurnSize, resumed: boolean): void {
    const s = this.sizes.get(ionId);
    if (!resumed || !s || s.nativeId !== nativeId) {
      this.sizes.set(ionId, { nativeId, first: t.input, last: t.input, chars: t.chars });
      return;
    }
    s.first ??= t.input;
    s.last = t.input ?? s.last;
    s.chars += t.chars;
  }

  /** The session's history is past its budget: the next turn starts fresh. */
  long(ionId: string, nativeId: string): boolean {
    const s = this.sizes.get(ionId);
    if (s?.nativeId !== nativeId) return false;
    const grown = s.first !== null && s.last !== null ? s.last - s.first : 0;
    return grown > ION_HISTORY_TOKENS || s.chars / CHARS_PER_TOKEN > ION_HISTORY_TOKENS;
  }
}
