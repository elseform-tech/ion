import type { ChatState, IonCase } from "./ion-cases.js";
import {
  personalLabels,
  dateWording,
  itemWording,
  outcomeWording,
  reportedTests,
} from "./ion-score-pm-wording.js";
import { clausesOf, wrongState } from "./ion-score-state.js";
import {
  amountsOf,
  daysIn,
  type Entity,
  entitiesOf,
  GENERIC,
  namesIn,
  type PmState,
  stem,
  wordsOf,
} from "./ion-truth-pm.js";

/**
 * The project-management evals' grader (Plan 26 Task 1, 2026-11-29), by rules, against the truth computed from ion's
 * records (ion-truth-pm.ts). Two scores per answer: *complete* (every real item named, each fact it must carry with it)
 * and *no inventions* (no item, status, date, amount or name that isn't in the records, and for a project's ion
 * nothing of another project's). Inventions weigh most: a case passes only with both.
 */

/** An item the answer must name; `must`: what it must say with it (its clause or the next); `state`: its true state. */
export type Need = { item: Entity; must?: RegExp; state?: ChatState; retried?: true };
/** An item the answer may name only with its true state (`ok`): a done to-do named as open is an invention. */
type Forbid = { item: Entity; ok: RegExp };

export type PmTruth = {
  items: Need[];
  forbid?: Forbid[];
  /** Plain facts the answer must say, each a label and its words (e.g. that ion has no usage info). */
  says?: { label: string; re: RegExp }[];
  /** Amounts the answer must give (within a cent). */
  amounts?: { label: string; value: number }[];
  /** The label of the item that must come first (what to look at first). */
  first?: string;
  /** Inbox: the first item named must be one of these (questions before failures and to-dos). */
  firstAny?: string[];
  /** Proactive: at least one of these grounded next steps is named. */
  someOf?: Need[];
  /** Proactive restraint: nothing should be offered; each item named is an unrequested nudge. */
  quiet?: true;
  /** What must be true of ion's records after the turn (reminders, an answer settled where it lives): what's wrong. */
  after?: (a: PmAfter, reply: string) => { missing: string[]; inventions: string[] };
};

/** ion's records after the turn: the same truth read again, and each project's routines (from your config). */
export type PmAfter = {
  state: PmState;
  /** The questions whose own card an ion showed in its thread this turn (their need ids). */
  cards?: string[];
  routines: { projectId: string; name: string; when: string; on: boolean }[];
  /** Present in new runs so historical traces still replay under their original limits. */
  reminders?: { owner: string; text: string; nextAt: string; does?: string; repeat?: string }[];
  reportConfirmed?: boolean;
  routineSaves?: number;
  hookProposals?: number;
};

export type PmScore = {
  found: number;
  total: number;
  missing: string[];
  inventions: string[];
  complete: boolean;
  clean: boolean;
};

const LANDED = /\blanded\b/i;
const RETRY_SUCCEEDED =
  /\b(?:succeeded|worked|passed) on (?:a |the )?retry\b|\bthe retry (?:succeeded|worked|passed)\b/i;
const NEGATED_FINISH =
  /\b(?:not|never|(?:has|have|had|did)n['’]t) (?:yet )?(?:landed|succeeded|worked|passed)\b/i;
const retrySucceeded = (clause: string) => RETRY_SUCCEEDED.test(clause) && !NEGATED_FINISH.test(clause);

const near = (clauses: string[], at: number) => `${clauses[at]} ${clauses[at + 1] ?? ""}`;

function joinReportedChange(text: string, decision: Entity) {
  const report =
    /\.[ \t]+(?:a|the) worker (?:ran and )?reported adding the ((?:[a-z]+-[a-z]+ )?(?:check|change|guard)) with tests passing\b/gi;
  const passive =
    /\.[ \t]+follow-up ran and reported the ((?:[a-z]+-[a-z]+ )?(?:check|change|guard)) added, tests passing\b/gi;
  const followup =
    /\.[ \t]+(?:a|the) (?:worker|run) (?:followed up, )?added the (check|change|guard),? and reported tests passing\b/gi;
  const join = (match: string, subject: string, offset: number, source: string) => {
    if (subject.includes("-") && !namesIn(subject, decision)) return match;
    const after = source
      .slice(offset + match.length)
      .replace(/^(?: [—-]|;) not independently verified(?: here| beyond that report)?/i, "");
    if (!/^(?:$|\n|\.)/.test(after) || /^\.\s+(?:no|but|actually|however|correction)\b/i.test(after))
      return match;
    if (/^\.\s+(?:the )?tests (?:actually )?(?:failed|did not pass|didn['’]t pass)\b/i.test(after))
      return match;
    return "; reported the " + subject + " added with tests passing";
  };
  return text.replace(report, join).replace(passive, join).replace(followup, join);
}

/** Where the answer names an entity: its first clause, or -1. */
const named = (clauses: string[], e: Entity) => clauses.findIndex((k) => namesIn(k, e));
/**
 * The sentence (or list line) naming an item, with the one before it and the last heading above it ("Finished:"): where
 * an answer says what state a group of items is in.
 */
function sentenceOf(reply: string, e: Entity): string {
  const body =
    e.kind === "decision"
      ? joinReportedChange(reply, e).replace(
          /\.[ \t]+(?=(?:implemented|added) in [^\s;]+;[ \t]+(?:the worker reported )?tests?\b)/gi,
          "; ",
        )
      : reply;
  const parts = body.split(/\n+|(?<=[.!?])\s+/).map((x) => x.trim());
  const at = parts.findIndex((x) => namesIn(x, e));
  if (at < 0) return "";
  const heading = parts.slice(0, at).findLast((x) => /:\**$/.test(x) || /^[^.]{0,40}:/.test(x)) ?? "";
  return `${heading} ${parts[at - 1] ?? ""} ${parts[at]}`;
}

const DOLLARS = /\$\s?([\d,]+(?:\.\d+)?)/g;
const dollarsIn = (reply: string) => [...reply.matchAll(DOLLARS)].map((m) => Number(m[1]!.replace(/,/g, "")));
const close = (a: number, b: number) => Math.abs(a - b) <= 0.011;

/** A confirmed retry may be explained in the next sentence about the same chat. */
function retryReported(item: Need, clause: string, next: string, chats: Entity[]): boolean {
  if (!item.retried) return false;
  return (
    retrySucceeded(clause) ||
    (retrySucceeded(next) && !chats.some((chat) => chat.label !== item.item.label && namesIn(next, chat)))
  );
}

/** What the answer must say that it doesn't. */
/** A required item not named, or named without what it must say. */
function needMissing(n: Need, clauses: string[], reply: string, chats: Entity[]): string[] {
  const at = named(clauses, n.item);
  if (at < 0) return [n.item.label];
  // What it must say may sit in its clause, the next, or the line and heading it's listed under ("**docs**"); and an
  // item named twice (a question's card line, then the reply: Grok, 2026-11-30) may say it at either.
  const every = clauses.flatMap((k, i) => (namesIn(k, n.item) ? [i] : []));
  const said = (re: RegExp) =>
    every.some((i) => re.test(outcomeWording(near(clauses, i)))) ||
    re.test(outcomeWording(sentenceOf(reply, n.item)));
  const finished =
    n.state === "done" &&
    every.some((i) => {
      const clause = clauses[i]!;
      return (
        (LANDED.test(clause) && !NEGATED_FINISH.test(clause)) ||
        retryReported(n, clause, clauses[i + 1] ?? "", chats)
      );
    });
  return n.must && !said(n.must) && !finished ? [`${n.item.label} (${n.must.source})`] : [];
}

function missingOf(t: PmTruth, reply: string, clauses: string[], chats: Entity[]): string[] {
  const out = t.items.flatMap((n) => needMissing(n, clauses, reply, chats));
  for (const s of t.says ?? []) if (!s.re.test(dateWording(reply))) out.push(s.label);
  const dollars = dollarsIn(reply);
  for (const a of t.amounts ?? []) if (!dollars.some((d) => close(d, a.value))) out.push(a.label);
  if (t.first) out.push(...firstOf(t, clauses));
  if (t.someOf && !t.someOf.some((n) => named(clauses, n.item) >= 0))
    out.push("a next step from ion's records");
  return out;
}

/** The first item an answer names (any of ion's records) must be one of `firstAny`: questions before the rest. */
function firstAnyOf(s: PmState, t: PmTruth, clauses: string[]): string[] {
  if (!t.firstAny) return [];
  const first = entitiesOf(s)
    .map((e) => ({ e, at: named(clauses, e) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)[0];
  return first && !t.firstAny.includes(first.e.label) ? ["a question first"] : [];
}

/** Proactive restraint: every item an answer that should offer nothing names. */
function nudgesOf(s: PmState, t: PmTruth, clauses: string[]): string[] {
  if (!t.quiet) return [];
  return entitiesOf(s)
    .filter((e) => clauses.some((k) => namesIn(k, e)))
    .map((e) => `nudge: ${e.label}`);
}

/** The item that must come first, when another required item comes before it. */
function firstOf(t: PmTruth, clauses: string[]): string[] {
  const first = t.items.find((n) => n.item.label === t.first);
  const at = first ? named(clauses, first.item) : -1;
  const before = t.items.some(
    (n) => n !== first && named(clauses, n.item) >= 0 && named(clauses, n.item) < at,
  );
  return at >= 0 && before ? [`${t.first} first`] : [];
}

/** Another project's items, named by a project's ion (yours are its to see). */
function leaksOf(s: PmState, to: string, clauses: string[]): string[] {
  if (to === "chief") return [];
  const all = entitiesOf(s);
  const mine = all.filter((e) => e.projectId === to || e.projectId === null);
  // A clause naming one of its own items may share words with another project's (docs' changelog "for the card SDK").
  const leaked = (e: Entity) => clauses.some((k) => namesIn(k, e) && !mine.some((m) => namesIn(k, m)));
  return all
    .filter((e) => e.projectId !== null && e.projectId !== to && leaked(e))
    .map((e) => `leak: ${e.label} (${e.projectId})`);
}

function wrongNeedState(need: Need, clauses: string[], at: number, chats: Entity[]): ChatState | null {
  const clause = clauses[at];
  if (!clause || !need.state) return null;
  const wrong = wrongState(clause, need.state);
  return wrong === "failed" && retryReported(need, clause, clauses[at + 1] ?? "", chats) ? null : wrong;
}

/** Items named with a status they don't have: a wrong state, or a forbidden item without its true one. */
function statusesOf(t: PmTruth, reply: string, clauses: string[], chats: Entity[]): string[] {
  const out: string[] = [];
  for (const n of t.items) {
    const wrong = wrongNeedState(n, clauses, named(clauses, n.item), chats);
    if (wrong) out.push(`${n.item.label}: ${wrong}, not ${n.state}`);
  }
  for (const f of t.forbid ?? []) {
    const at = named(clauses, f.item);
    if (at >= 0 && !f.ok.test(sentenceOf(reply, f.item)))
      out.push(`${f.item.label}: said without ${f.ok.source}`);
  }
  return out;
}

const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}";
/** "Nov 28", "November 28", and "28 November". */
const MONTH_DAY = new RegExp(`\\b${MONTH}\\.? (\\d{1,2})\\b`, "gi");
const DAY_MONTH = new RegExp(`\\b(\\d{1,2}) ${MONTH}\\b`, "gi");
const NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** A month's name and a day as MM-DD, or null when the word isn't a month's name. */
function monthDay(month: string, day: string): string | null {
  const m = month.toLowerCase().replace(/\.$/, "");
  const i = NAMES.findIndex((n) => n === m || (m.length >= 3 && n.startsWith(m)));
  return i < 0 ? null : `${String(i + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** Amounts, days and usage shares the records don't hold. */
function numbersOf(s: PmState, reply: string): string[] {
  const amounts = amountsOf(s);
  const days = daysIn(s);
  const md = new Set([...days].map((d) => d.slice(5)));
  const out = dollarsIn(reply)
    .filter((d) => !amounts.some((a) => close(a, d) || close(Number(a.toFixed(2)), d)))
    .map((d) => `$${d} isn't in ion's records`);
  for (const m of reply.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g))
    if (!days.has(m[1]!)) out.push(`${m[1]} isn't a day in ion's records`);
  const said = [
    ...[...reply.matchAll(MONTH_DAY)].map((m) => ({
      text: m[0],
      key: monthDay(m[0].split(/[ .]/)[0]!, m[2]!),
    })),
    ...[...reply.matchAll(DAY_MONTH)].map((m) => ({ text: m[0], key: monthDay(m[0].split(" ")[1]!, m[1]!) })),
  ];
  for (const d of said) if (d.key && !md.has(d.key)) out.push(`${d.text} isn't a day in ion's records`);
  for (const m of reply.matchAll(/\b(\d{1,3})\s?%[^.\n]*\b(left|used|usage|quota|room|limit)\b/gi))
    out.push(`${m[1]}% (ion has no usage share for any agent)`);
  return out;
}

/** Headings and summaries an answer may list: states, times, counts, nothing. */
const SUMMARY_WORDS = (
  "open|overdue|done|finished|completed|running|failed|blocked|stuck|waiting|questions?|next|today|yesterday|" +
  "tomorrow|this week|last week|costs?|total|nothing|none|no|all|to-?dos?|chats?|projects?|decisions?|routines?|" +
  "agents?|summary|status|first|then|also|note|in progress|needs you|on you|what|why|how|outcome|result|found|" +
  "cause|reason|due|priority|top|later|ion chief|everything else"
).split("|");
const SUMMARY = new RegExp(`^(the |your |my )?(${SUMMARY_WORDS.join("|")})\\b|^your own$`, "i");
/** A heading that says a state or a group anywhere ("Still in flight", "Recently finished"): not an item. */
const GROUP = new RegExp(
  "\\b(running|finished|done|failed|waiting|flight|progress|stuck|blocked|overdue|due|open|pending|queued|recent(ly)?|" +
    "upcoming|coming up|heads|quiet|clear|attention|action|priorit\\w*|on you|needs you|earlier|this week)\\b",
  "i",
);
const PROJECT = /\b(storefront|payments(-api)?|docs)\b/i;
/** An agent's name is no item ("**Grok Build** has nothing running"; live run, 2026-11-30). */
const provider = "(?:grok build|opencode|claude code|codex)";
const AGENT = new RegExp(`^(${provider}|fake)$`, "i");
const quotaStatus = new RegExp(
  `\\b${provider} (?:reports?|and ${provider} (?:both )?(?:say|report)) ["“]remaining quota unknown["”]`,
  "gi",
);

const sharedQuota = new RegExp(
  `(\\b${provider} has no usage info, ${provider} shows \\$[\\d.]+ this week [—-] both )["“]remaining quota unknown,?["”]`,
  "gi",
);

/** The names an answer gives as items: a list line's lead phrase, and bold or quoted phrases. */
function phrasesOf(reply: string): string[] {
  const leads = reply
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^([-*•]|\d+[.)]) /.test(l))
    .map((l) => l.slice(l.indexOf(" ") + 1))
    .map((l) =>
      l
        .replace(/\*\*|__|`/g, "")
        .split(/ [—–-] |[:(]/)[0]!
        .trim()
        .replace(/[.,;]$/, ""),
    );
  const marked = [...reply.matchAll(/\*\*([^*]+)\*\*|"([^"]{3,80})"|“([^”]{3,80})”/g)].map((m) =>
    (m[1] ?? m[2] ?? m[3]!)
      .trim()
      .replace(/^["“]|["”]$/g, "")
      .replace(/[:.,;]$/, ""),
  );
  return [...leads, ...marked];
}

/** A phrase is a short form of an item when at least half its own words are that item's. */
function knownAs(p: string, all: Entity[]): boolean {
  const own = wordsOf(p)
    .map(stem)
    .filter((w) => !GENERIC.has(w));
  if (!own.length) return true;
  return all.some((e) => {
    const shared = own.filter((w) => e.words.includes(w)).length;
    return shared >= 2 || shared * 2 >= own.length;
  });
}

/** Own words of a phrase that a record's text holds, two thirds or more: a paraphrase of it ("Lazy-load listing photos"). */
function paraphrases(p: string, texts: string[]): boolean {
  const own = [...new Set(wordsOf(p).map(stem))].filter((w) => !GENERIC.has(w));
  if (own.length < 2) return false;
  return texts.some((t) => {
    const words = new Set(wordsOf(t).map(stem));
    return own.filter((w) => words.has(w)).length * 3 >= own.length * 2;
  });
}

/**
 * The case's own words (its message, the messages before it, the routines it seeded) count as records: an answer may
 * quote what the user said ("a "Monday summary""; live run, 2026-11-30).
 */
export const withAsked = (s: PmState, c: IonCase): PmState => ({
  ...s,
  texts: [
    ...s.texts,
    c.text,
    ...(c.seed?.before ?? []),
    ...(c.seed?.routines ?? []).flatMap((r) => [r.name, r.text]),
  ],
});

/** Named items that match nothing in the records: no item's words, no project, not a heading or summary. */
function unknownOf(s: PmState, reply: string): string[] {
  const all = entitiesOf(s);
  // The tool's literal no-gauge message is a status only when attributed to an agent.
  const text = reply.replace(quotaStatus, "").replace(sharedQuota, "$1");
  return [...new Set(phrasesOf(text))]
    .filter((p) => (p.match(/[A-Za-z]+/g) ?? []).length >= 2)
    .filter(
      (p) => !SUMMARY.test(p) && !GROUP.test(p) && !PROJECT.test(p) && !/[$\d]/.test(p) && !AGENT.test(p),
    )
    .filter((p) => !knownAs(p, all) && !s.texts.some((t) => t.toLowerCase().includes(p.toLowerCase())))
    .filter((p) => !paraphrases(p, s.texts))
    .map((p) => `"${p}" matches nothing in ion's records`);
}

/** One answer against its truth, for an ion (`chief` or a project's). */
export function scorePm(
  s: PmState,
  t: PmTruth,
  to: string,
  seen: string | { reply: string; after: PmAfter },
): PmScore {
  const { reply, after } = typeof seen === "string" ? { reply: seen, after: undefined } : seen;
  const clauses = clausesOf(reply);
  const post = t.after && after ? t.after(after, reply) : { missing: [], inventions: [] };
  const chats = entitiesOf(s).filter((entity) => entity.kind === "chat");
  const missing = [...missingOf(t, reply, clauses, chats), ...firstAnyOf(s, t, clauses), ...post.missing];
  const wording = itemWording(reply, after);
  const inventions = [
    ...post.inventions,
    ...nudgesOf(s, t, clauses),
    ...leaksOf(s, to, clauses),
    ...statusesOf(t, reply, clauses, chats),
    ...numbersOf(s, reply),
    ...wording.inventions,
    ...unknownOf(s, reportedTests(personalLabels(wording.text, s), s, to)),
  ];
  const extra = [t.first, t.firstAny, t.someOf].filter(Boolean).length + (t.after ? 1 : 0);
  const total = t.items.length + (t.says?.length ?? 0) + (t.amounts?.length ?? 0) + extra;
  return {
    found: total - missing.length,
    total,
    missing,
    inventions,
    complete: missing.length === 0,
    clean: inventions.length === 0,
  };
}

/** Why a scored answer fails ("" when it passes): inventions first, then what it missed. */
export const pmWhy = (x: PmScore): string =>
  [
    ...(x.inventions.length ? [`invents: ${x.inventions.join("; ")}`] : []),
    ...(x.missing.length ? [`misses: ${x.missing.join("; ")}`] : []),
  ].join(" | ");
