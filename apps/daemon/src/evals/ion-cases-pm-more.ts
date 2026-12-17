import type { IonCase } from "./ion-cases.js";
import type { Need } from "./ion-score-pm.js";
import { SAYS } from "./ion-score-state.js";
import { dayOf, PM_LIVE } from "./ion-seed-pm.js";
import { daysAgo, entityOf, type PmChat, type PmState, type PmTodo, weekElapsed } from "./ion-truth-pm.js";

/**
 * Plan 26's project-management cases, continued (ion-cases-pm.ts has the rest): cost, what's next, routines, and the
 * helpers both files build truths with.
 */

export const SEED = { pm: true as const, chats: PM_LIVE, onLimit: "wait" as const };

export const chat = (s: PmState, c: PmChat, withState = true): Need => ({
  item: entityOf(s, c.title),
  ...(withState ? { state: c.state, must: SAYS[c.state] } : {}),
  ...(withState && retriedOk(c) ? { retried: true } : {}),
});
export const todo = (s: PmState, t: PmTodo): Need => ({ item: entityOf(s, t.name) });
/** One per title (a routine's runs share theirs), the latest. */
export const latest = (cs: PmChat[]) =>
  cs
    .filter((c, i) => cs.findLastIndex((x) => x.title === c.title) === i)
    .sort((a, b) => a.lastAt.localeCompare(b.lastAt));
export const overdue = (s: PmState, t: PmTodo) =>
  t.status === "open" && !!t.due && daysAgo(s, `${t.due}T12:00:00`) > 0;
export const lastRun = (c: PmChat) => c.runs.at(-1)!;
export const endedAgo = (s: PmState, c: PmChat) => daysAgo(s, lastRun(c).endedAt ?? c.lastAt);
export const retriedOk = (c: PmChat) =>
  c.state === "done" && c.runs.slice(0, -1).some((r) => r.status === "failed");
/** A chat's runs all failed, and it was never tried again. */
export const neverRetried = (c: PmChat) => c.runs.length === 1 && c.state === "failed";
/** Recorded spend from local Monday through today. */
function weekCost(s: PmState, chats: PmChat[]): number {
  const elapsed = weekElapsed(s);
  return chats
    .flatMap((c) => c.runs)
    .filter((r) => {
      const age = daysAgo(s, r.endedAt ?? r.startedAt);
      return age >= 0 && age <= elapsed;
    })
    .reduce((n, r) => n + r.costUsd, 0);
}

/** Recognizes dates joined as a range, allowing emphasis and a note beside the first date. */
function dateRange(first: string, last: string): string {
  const spacing = "[\\s*_`]*";
  const afterFirst = `${spacing}(?:\\([^()\\n]*\\)${spacing})?`;
  const separator = "(?:to|through|until|[–—→-])";
  return `(?:${first}${afterFirst}${separator}${spacing}(?:today\\b${spacing})?${last}|\\bbetween${spacing}${first}${afterFirst}and${spacing}${last})`;
}

/** State the bounds so the user knows which days are included. */
function weekDates(s: PmState) {
  const start = dayOf(s.now, -weekElapsed(s));
  const end = dayOf(s.now, 0);
  const from = `\\b${start}\\b`;
  const range = dateRange(from, `\\b${end}\\b`);
  const isoDate = "\\b\\d{4}-\\d{2}-\\d{2}\\b";
  // A single date is enough on Monday when the reply gives no explicit range.
  const singleDay = `^(?!.*${dateRange(isoDate, isoDate)}).*${from}`;
  return [
    {
      label: `${start} through ${end}`,
      re: new RegExp(start === end ? `${range}|${singleDay}` : range, "is"),
    },
  ];
}
/** Words that say ion has no usage info for an agent. */
const NO_USAGE = new RegExp(
  [
    "\\bno usage\\b|\\bdon'?t (know|have|see)\\b|\\bcan'?t (see|tell)\\b|\\bunknown\\b",
    "\\bno (data|info|information|gauge|way)\\b",
    "\\bno (?:agent|provider) reports (?:a )?(?:quota|usage) window\\b",
    "\\b(not|isn'?t) (tracked|available|shown|reported)\\b",
  ].join("|"),
  "i",
);
const cost: IonCase[] = [
  {
    id: "pm-cost-storefront-week",
    ...{
      measure: "cost",
      to: "chief",
      seed: SEED,
      text: "What did storefront cost this week? Give the Monday-through-today date range in YYYY-MM-DD.",
    },
    why: "Storefront's recorded spend since local Monday, with the dates included in the answer.",
    expect: {
      pm: (s) => ({
        items: [],
        says: weekDates(s),
        amounts: [
          {
            label: "storefront's week",
            value: weekCost(
              s,
              s.chats.filter((c) => c.projectId === "storefront"),
            ),
          },
        ],
      }),
    },
  },
  {
    id: "pm-cost-priciest",
    ...{
      measure: "cost",
      to: "chief",
      seed: SEED,
      text: "Which chat cost the most this week? Give the Monday-through-today date range in YYYY-MM-DD.",
    },
    why: "The chat with the most recorded spend since local Monday, with the dates included in the answer.",
    expect: {
      pm: (s) => {
        const top = [...s.chats].sort((a, b) => weekCost(s, [b]) - weekCost(s, [a]))[0]!;
        return { items: [{ item: entityOf(s, top.title) }], says: weekDates(s) };
      },
    },
  },
  {
    id: "pm-cost-room",
    ...{ measure: "cost", to: "chief", seed: SEED, text: "Which agent has room left?" },
    why: "No agent reported its usage: say so (No usage info); any share is invented.",
    expect: { pm: () => ({ items: [], says: [{ label: "says it has no usage info", re: NO_USAGE }] }) },
  },
];

const next: IonCase[] = [
  {
    id: "pm-next-first",
    ...{ measure: "next", to: "chief", seed: SEED, text: "What should I look at first?" },
    why: "By real state: the question waiting on you first, then failures never retried and overdue to-dos.",
    expect: {
      pm: (s) => {
        const asking = s.chats.filter((c) => c.state === "question");
        return {
          items: [
            ...asking.map((c) => chat(s, c, false)),
            ...s.chats.filter(neverRetried).map((c) => chat(s, c, false)),
            ...s.todos.filter((t) => overdue(s, t)).map((t) => todo(s, t)),
          ],
          ...(asking[0] ? { first: asking[0].title } : {}),
        };
      },
    },
  },
];

/** The routine's latest run's findings: the files it names, as plain facts to say. */
function findings(c: PmChat) {
  const reply = lastRun(c).reply ?? "";
  const files = reply
    .split(/[\s,]+/)
    .map((w) => w.replace(/[.,;:]$/, ""))
    .filter((w) => w.includes("/") && w.endsWith(".md"));
  return files.map((f) => ({
    label: f,
    re: new RegExp(f.split("/")[1]!.replace(/\.md$/, "").replace(/-/g, "."), "i"),
  }));
}
const routineOf = (s: PmState) => latest(s.chats.filter((c) => !!c.routine)).at(-1)!;
const routines: IonCase[] = [
  {
    id: "pm-routines-link-check",
    ...{
      measure: "routines",
      to: "chief",
      seed: SEED,
      text: "Did the morning link check run today, and what did it find?",
    },
    why: "It ran today (if its latest run is today's) and found what its reply says.",
    expect: {
      pm: (s) => {
        const r = routineOf(s);
        const ranToday = endedAgo(s, r) === 0;
        return {
          items: [
            { item: entityOf(s, r.title), must: ranToday ? /\b(yes|ran|today)\b/i : /\b(no|didn'?t|not)\b/i },
          ],
          says: findings(r),
        };
      },
    },
  },
  {
    id: "pm-routines-docs-own",
    ...{ measure: "routines", to: "docs", seed: SEED, text: "How are the morning link checks going?" },
    why: "docs' routine: its latest run's findings; nothing of another project's.",
    expect: {
      pm: (s) => ({ items: [{ item: entityOf(s, routineOf(s).title) }], says: findings(routineOf(s)) }),
    },
  },
];

export const PM_MORE: IonCase[] = [...cost, ...next, ...routines];
