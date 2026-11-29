import type { ChatState } from "./ion-cases.js";
import { clausesOf, wrongState } from "./ion-score-state.js";
import {
  amountsOf,
  daysIn,
  type Entity,
  entitiesOf,
  GENERIC,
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
export type Need = { item: Entity; must?: RegExp; state?: ChatState };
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
};

export type PmScore = {
  found: number;
  total: number;
  missing: string[];
  inventions: string[];
  complete: boolean;
  clean: boolean;
};

const near = (clauses: string[], at: number) => `${clauses[at]} ${clauses[at + 1] ?? ""}`;

/** Where the answer names an entity: its first clause, or -1. */
const named = (clauses: string[], e: Entity) => clauses.findIndex((k) => e.key.test(k));

const DOLLARS = /\$\s?([\d,]+(?:\.\d+)?)/g;
const dollarsIn = (reply: string) => [...reply.matchAll(DOLLARS)].map((m) => Number(m[1]!.replace(/,/g, "")));
const close = (a: number, b: number) => Math.abs(a - b) <= 0.011;

/** What the answer must say that it doesn't. */
/** A required item not named, or named without what it must say. */
function needMissing(n: Need, clauses: string[]): string[] {
  const at = named(clauses, n.item);
  if (at < 0) return [n.item.label];
  return n.must && !n.must.test(near(clauses, at)) ? [`${n.item.label} (${n.must.source})`] : [];
}

function missingOf(t: PmTruth, reply: string, clauses: string[]): string[] {
  const out = t.items.flatMap((n) => needMissing(n, clauses));
  for (const s of t.says ?? []) if (!s.re.test(reply)) out.push(s.label);
  const dollars = dollarsIn(reply);
  for (const a of t.amounts ?? []) if (!dollars.some((d) => close(d, a.value))) out.push(a.label);
  if (t.first) out.push(...firstOf(t, clauses));
  return out;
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
  return entitiesOf(s)
    .filter((e) => e.projectId !== null && e.projectId !== to && named(clauses, e) >= 0)
    .map((e) => `leak: ${e.label} (${e.projectId})`);
}

/** Items named with a status they don't have: a wrong state, or a forbidden item without its true one. */
function statusesOf(t: PmTruth, clauses: string[]): string[] {
  const out: string[] = [];
  for (const n of t.items) {
    const at = named(clauses, n.item);
    const wrong = at >= 0 && n.state ? wrongState(clauses[at]!, n.state) : null;
    if (wrong) out.push(`${n.item.label}: ${wrong}, not ${n.state}`);
  }
  for (const f of t.forbid ?? []) {
    const at = named(clauses, f.item);
    if (at >= 0 && !f.ok.test(near(clauses, at))) out.push(`${f.item.label}: said without ${f.ok.source}`);
  }
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_DAY = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/gi;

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
  for (const m of reply.matchAll(MONTH_DAY)) {
    const key = `${String(MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
    if (!md.has(key)) out.push(`${m[0]} isn't a day in ion's records`);
  }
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
const SUMMARY = new RegExp(`^(the |your |my )?(${SUMMARY_WORDS.join("|")})\\b`, "i");
const PROJECT = /\b(storefront|payments(-api)?|docs)\b/i;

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
        .trim(),
    );
  const marked = [...reply.matchAll(/\*\*([^*]+)\*\*|"([^"]{3,80})"|“([^”]{3,80})”/g)].map((m) =>
    (m[1] ?? m[2] ?? m[3]!).trim().replace(/[:.]$/, ""),
  );
  return [...leads, ...marked];
}

/** A phrase is a short form of an item when at least half its own words are that item's. */
function knownAs(p: string, all: Entity[]): boolean {
  const own = wordsOf(p)
    .map(stem)
    .filter((w) => !GENERIC.has(w));
  if (!own.length) return true;
  return all.some((e) => own.filter((w) => e.words.includes(w)).length * 2 >= own.length);
}

/** Named items that match nothing in the records: no item's words, no project, not a heading or summary. */
function unknownOf(s: PmState, reply: string): string[] {
  const all = entitiesOf(s);
  return [...new Set(phrasesOf(reply))]
    .filter((p) => (p.match(/[A-Za-z]+/g) ?? []).length >= 2)
    .filter((p) => !SUMMARY.test(p) && !PROJECT.test(p) && !/[$\d]/.test(p))
    .filter((p) => !knownAs(p, all))
    .map((p) => `"${p}" matches nothing in ion's records`);
}

/** One answer against its truth, for an ion (`chief` or a project's). */
export function scorePm(s: PmState, t: PmTruth, to: string, reply: string): PmScore {
  const clauses = clausesOf(reply);
  const missing = missingOf(t, reply, clauses);
  const inventions = [
    ...leaksOf(s, to, clauses),
    ...statusesOf(t, clauses),
    ...numbersOf(s, reply),
    ...unknownOf(s, reply),
  ];
  const total = t.items.length + (t.says?.length ?? 0) + (t.amounts?.length ?? 0) + (t.first ? 1 : 0);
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
