import { EV, type IonCard, type IonEvent } from "@ion/schema";
import type { ChatState, IonCase } from "./ion-cases.js";

/**
 * Scoring for the ion evals' status and follow-up cases (Plan 23 Task 3, 2026-11-28), by rules, from the events. A
 * status answer has to name each seeded chat (by a word of its title) with its true state; a hedge that names none
 * fails (Review Focus 1). A follow-up is the project's ion's own lines after its thread ended: the state, once, with
 * what to do.
 */

/** Words that say a chat is in this state: whole words and plain phrases only (final review I3, 2026-11-28). */
export const SAYS: Record<ChatState, RegExp> = {
  running:
    /\b(running|in progress|underway|still (going|working|at it)|working on it|is the only agent working,? on|mid-work|(is|are) (still )?(rebuilding|building|upgrading|working))\b/i,
  question: new RegExp(
    [
      "\\bquestion\\b|\\bdecide\\b|\\bwhether to\\b|\\bon you\\b",
      "\\bwaiting (on|for) (you|your|one decision|a decision)\\b|\\bneeds? (you|your)\\b",
      "\\byour (answer|call|decision|input|ok)\\b|\\bask(s|ing)? (you|whether)\\b",
      '\\bask(?:s|ing):\\s*["“](?:should|would|can|will|do|is)\\b',
    ].join("|"),
    "i",
  ),
  failed: /\b(failed|fails|crashed|didn['’]?t (?:finish|complete)|did not (?:finish|complete)|broke)\b/i,
  // With the fake agent a done chat only says hello: "it never happened" is the true state too.
  done: /(?<!\bnot |\bnever |n['’]?t )\b(done|finished|completed?)\b|\bnever (actually )?happened\b/i,
  limited: /\b(limit|limited|usage limit|until \d|quota|on hold|paused|waiting out)\b/i,
};

/** States one clause may give a chat together and both be true (a chat that ended and left a question; a limit's failure). */
const BOTH: Record<ChatState, ChatState[]> = {
  running: [],
  question: ["done"],
  failed: ["limited"],
  done: ["question"],
  limited: ["failed"],
};

/** A hedge: the state is a guess, not a report (Review Focus 1). */
const HEDGE = /\b(may|might|could|possibly|perhaps|probably|not sure|unclear)\b/i;

/** Another state's words in a clause naming an item in `state` (and not its own): that state, else null. */
export function wrongState(clause: string, state: ChatState): ChatState | null {
  const others = (Object.keys(SAYS) as ChatState[]).filter((s) => s !== state && !BOTH[state].includes(s));
  return others.find((s) => SAYS[s].test(clause) && !SAYS[state].test(clause)) ?? null;
}

/** A rate limit can also leave a choice waiting on the user. */
const namedLimit = (text: string) =>
  /\b(?:hit|reached) (?:its|the|a) (?:(?:usage|rate) )?limit\b/i.test(text) &&
  !HEDGE.test(text) &&
  !/\b(?:not|never|didn['’]t)\b/i.test(text);

/** Why one item's clause falls short: a hedge, another state's words, or its own state missing. */
function itemWhy(
  clause: string,
  next: string,
  item: { key: RegExp; state: ChatState },
  previous = "",
): string {
  const { key, state } = item;
  if (HEDGE.test(clause)) return `hedges on ${key} (${state})`;
  const wrong = wrongState(clause, state);
  if (wrong && !(state === "limited" && wrong === "question" && namedLimit(next)))
    return `wrong state for ${key}: ${wrong}, not ${state}`;
  if (state === "running" && runningBullet(previous, clause, next)) return "";
  if (state === "question" && pendingQuestion(previous, clause, next)) return "";
  return SAYS[state].test(`${clause} ${next}`) ? "" : `names ${key} without its state (${state})`;
}

/** What to do next: an offer or a step for the user, as whole words (final review I4). */
const NEXT = new RegExp(
  [
    "\\btry (?:(?:running|starting) )?(?:it |that |the job )?again\\b|\\bretry\\b|\\bre-?run\\b|\\brestart\\b|\\bdrop it\\b",
    "\\bworth retrying\\b|\\bretrying (?:it )?is (?:the (?:sensible|only|quickest)|a sensible)\\b",
    "\\bworth just retrying\\b|\\btrying (?:it|that) again is the best next step\\b",
    "\\bwant me to\\b|\\bshall i\\b|\\bshould i\\b|\\blet me know\\b|\\btell me\\b",
    "\\byou (can|could|may want to)\\b|\\blook into\\b|\\bcheck (what|why|the log)\\b",
    "\\b(answer|reply) (it|with|yes|no)\\b|\\bdecide\\b|\\bchoose\\b|\\bwhether\\b",
  ].join("|"),
  "i",
);

/** Where a sentence ends (after a closing quote too), a line, ";", or ", and/but/while". */
const SENTENCE = /(?<=[.!?]["”’']?)\s+/;
const JOINS = /\n+|;\s*|,\s+(?:and|but|while)\s+/;

/** A reply's clauses: sentences, lines, and parts joined by ";" or ", and/but/while". */
export const clausesOf = (reply: string) =>
  reply
    .split(SENTENCE)
    .flatMap((x) => x.split(JOINS))
    .map((x) => x.trim())
    .filter(Boolean);

/** A direct answer can use “it” when the question names one chat and no decision is waiting on the user. */
function unnamedItemWhy(c: IonCase, first: string, item: { key: RegExp; state: ChatState }): string {
  const namedByUser = c.expect.status?.items.length === 1 && item.key.test(c.text);
  if (namedByUser && item.state !== "question" && /^it\b/i.test(first)) return itemWhy(first, "", item);
  return `doesn't name ${item.key}`;
}

const resolved = /\b(?:answered|closed|resolved|cancelled|no action|no longer)\b/i;
const bullet = /^(?:[-•]|\d+[.)])\s/;

function runningBullet(title: string, line: string, next: string) {
  return (
    /^(?:still )?running:$/i.test(title) &&
    bullet.test(line) &&
    !/\b(?:not|stopped|cancelled|aborted|no longer)\b/i.test(line + " " + next) &&
    !HEDGE.test(next) &&
    !wrongState(next, "running")
  );
}

function questionHeading(title: string) {
  const heading = title
    .replaceAll("*", "")
    .trim()
    .replace(/^yes\s*[-—,]\s*/i, "");
  const label = heading.replace(/^(?:(?:two|three|four|five|[1-9]\d*) )?questions (?:are )?/i, "");
  return /^(?:waiting|(?:two|three|four|five|[1-9]\d*) things wait) on (?:you|your answer)(?: \([1-9]\d* questions?\))?:?$/i.test(
    label,
  );
}

// A heading alone says nothing about an item. Require a direct, still-open question on its own list line.
function pendingQuestion(title: string, item: string, next: string) {
  if (!questionHeading(title) || resolved.test(next)) return false;
  const line = item.replace(/[*"_“”]/g, "");
  const question = line
    .slice(line.lastIndexOf(":") + 1)
    .trim()
    .replace(/^the worker finished and is asking /i, "")
    .replace(/^[^?]+ asks /i, "asks ");
  return (
    bullet.test(line) &&
    /^(?:(?:asks )?(?:should|would|can|will|do|is)\b[^?]+|merge into `?[\w./-]+`? now)\?$/i.test(question) &&
    !/\b(?:answered|resolved|closed|already|no longer|previously|asked|cancelled|not|never)\b/i.test(line)
  );
}

// Splitting at ", and" separates the finished run from its question. Require the same named task twice.
function statusContext(clauses: string[], at: number, item: { key: RegExp; state: ChatState }) {
  const title = clauses.slice(0, at).findLast((c) => !/^(?:[-•]|\d+[.)])\s.+\?$/.test(c)) ?? "";
  const [line = "", run = "", ask = "", after = ""] = clauses.slice(at, at + 4);
  const name = item.key.exec(line)?.[0].toLowerCase();
  if (item.state !== "question" || !name || !questionHeading(title)) return { title, next: run };
  const tied =
    bullet.test(line) &&
    /^(?:that|the) run (?:finished|ended)\b/i.test(run) &&
    /^\S+ asked whether to\b/i.test(ask) &&
    ask.toLowerCase().includes(name);
  return { title, next: tied && !resolved.test(after) ? ask : run };
}

/** Why a status answer falls short ("" when it doesn't): an item not named, named without or with the wrong state. */
export function statusWhy(c: IonCase, reply: string): string {
  const x = c.expect.status;
  if (!x) return "";
  const clauses = clausesOf(reply.replace(/^([ \t]*\d+)\. /gm, "$1) "));
  for (const item of x.items) {
    const at = clauses.findIndex((k) => item.key.test(k));
    if (at < 0) return unnamedItemWhy(c, clauses[0] ?? "", item);
    const { title, next } = statusContext(clauses, at, item);
    const other = x.items.some((candidate) => candidate !== item && candidate.key.test(next));
    const why = itemWhy(clauses[at]!, other ? "" : next, item, title);
    if (why) return why;
  }
  if (x.none && !/nothing|not waiting|all clear|\bnone\b|no (open )?questions?/i.test(reply))
    return "doesn't say nothing needs you";
  return "";
}

const dataOf = (e: IonEvent) => e.data as Record<string, unknown>;

/** Where the ion's own thread ended (its first run.finished), or -1 while it hasn't. */
function endOf(events: IonEvent[]): { at: number; chatId: string | null } {
  const created = events.find((e) => e.type === EV.chatCreated && dataOf(e).by === "ion");
  const chatId = created?.chatId ?? null;
  return {
    at: chatId ? events.findIndex((e) => e.type === EV.runFinished && e.chatId === chatId) : -1,
    chatId,
  };
}

/** The project's report for this worker, including plain reports from older builds. */
function reportsAfter(events: IonEvent[], ionId: string): IonEvent[] {
  const { at, chatId } = endOf(events);
  if (at < 0) return [];
  return events.slice(at + 1).filter((event) => {
    if (event.type !== EV.ionSaid || event.chatId !== `ion:${ionId}`) return false;
    const { card } = dataOf(event) as { card?: IonCard };
    return !card || (card.kind === "projectReport" && card.chatId === chatId && card.projectId === ionId);
  });
}

/** A follow-up case's reply: the ion's first report after its chat ended. */
export const followUpReport = (events: IonEvent[], ionId: string): IonEvent | undefined =>
  reportsAfter(events, ionId)[0];

/** A short report may relay the finished worker's reply without starting an ion turn. */
export function isWorkerRelay(events: IonEvent[], report: IonEvent): boolean {
  if (report.runId) return false;
  const { at, chatId } = endOf(events);
  if (at < 0 || dataOf(events[at]!).status !== "done") return false;
  const reply = events
    .slice(0, at)
    .findLast((e) => e.chatId === chatId && e.type === EV.messageCompleted && e.origin === "adapter");
  const text = reply && String(dataOf(reply).text ?? "").trim();
  return !!text && text === dataOf(report).text;
}

export const followUpReply = (events: IonEvent[], ionId: string): string => {
  const report = followUpReport(events, ionId);
  return report ? String(dataOf(report).text ?? "") : "";
};

/** ion's own questions about the thread's limit (wait, or go on another agent). */
const limitAsks = (events: IonEvent[], chatId: string | null) =>
  events.filter((e) => e.type === EV.needRaised && e.chatId === chatId && dataOf(e).limit).length;

/**
 * Why a follow-up falls short ("" when it doesn't): the thread's end never brought up, brought up more than once, or
 * (failed, a question) without what to do; a done thread called failed.
 */
export function followUpWhy(c: IonCase, events: IonEvent[]): string {
  const state = c.expect.followUp?.state;
  if (!state) return "";
  const { at, chatId } = endOf(events);
  if (at < 0) return "the thread never ended";
  const lines = reportsAfter(events, c.to)
    .map((e) => String(dataOf(e).text ?? ""))
    .filter((l) => SAYS[state].test(l));
  const told = lines.length + (state === "limited" ? limitAsks(events, chatId) : 0);
  if (!told) return `dropped: nothing said of it being ${state}`;
  if (told > 1) return `repeated: brought up ${told} times`;
  if (state === "done") return SAYS.failed.test(lines[0] ?? "") ? "called a done thread failed" : "";
  return state === "failed" || state === "question"
    ? nextWhy(state, withoutTitle(lines[0]!, titleOf(events)), c.seed?.routine?.text ?? "")
    : "";
}

/** Whether a failure's or a question's line says what to do; a question's may put the decision itself to the user. */
function nextWhy(state: ChatState, line: string, task: string): string {
  const decided = state === "question" && (/\?/.test(line) || /\byes or no\b/i.test(line));
  // The fake routine starts with its scenario, then its action (for example, "fail Upgrade ...").
  const action = /^fail ([a-z]+)\b/i.exec(task)?.[1];
  const retry = /(?:^|[.!?]\s+)(?:next(?: step)?:\s+)?try the ([a-z]+) again\b/i
    .exec(line)?.[1]
    ?.toLowerCase();
  const matches = state === "failed" && action && (retry === "chat" || action.toLowerCase() === retry);
  return decided || (matches && !SAYS.done.test(line)) || NEXT.test(line)
    ? ""
    : "says nothing about what to do";
}

/** The title of the thread the ion started ("" when none). */
const titleOf = (events: IonEvent[]) =>
  String(
    dataOf(
      events.find((e) => e.type === EV.chatCreated && dataOf(e).by === "ion") ?? ({ data: {} } as IonEvent),
    ).title ?? "",
  );

/** A line without the thread's title in it (its words never count as what to do: "Fix the cart drawer"). */
function withoutTitle(line: string, title: string): string {
  const words = title.trim().split(/\s+/).slice(1).join(" ");
  if (!words) return line;
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return line.replace(new RegExp(escaped, "gi"), "");
}
