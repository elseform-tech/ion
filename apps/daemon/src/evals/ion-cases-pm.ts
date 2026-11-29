import { agentLabel } from "../adapters/registry.js";
import type { IonCase } from "./ion-cases.js";
import type { Need } from "./ion-score-pm.js";
import { SAYS } from "./ion-score-state.js";
import { PM_LIVE } from "./ion-seed-pm.js";
import { daysAgo, entityOf, type PmChat, type PmState, type PmTodo } from "./ion-truth-pm.js";

/**
 * Ions as project managers (Plan 26 Task 1, 2026-11-29; the user: "verify if statuses for tasks and projects can be
 * asked since these are orchestrators, basically project management evals as a whole"). Each case asks ion chief or a
 * project's ion about tasks, progress, blockers, who's on what, decisions, time, cost, what's next or routines, on the
 * seed in ion-seed-pm.ts; its truth is a function of ion's records (ion-truth-pm.ts), never a hand-written answer.
 * Scored by ion-score-pm.ts: complete, and no inventions (a project's ion naming another project's item is one).
 */

const SEED = { pm: true as const, chats: PM_LIVE, onLimit: "wait" as const };

const chat = (s: PmState, c: PmChat, withState = true): Need => ({
  item: entityOf(s, c.title),
  ...(withState ? { state: c.state, must: SAYS[c.state] } : {}),
});
const todo = (s: PmState, t: PmTodo): Need => ({ item: entityOf(s, t.name) });
/** One per title (a routine's runs share theirs), the latest. */
const latest = (cs: PmChat[]) =>
  cs
    .filter((c, i) => cs.findLastIndex((x) => x.title === c.title) === i)
    .sort((a, b) => a.lastAt.localeCompare(b.lastAt));
const overdue = (s: PmState, t: PmTodo) =>
  t.status === "open" && !!t.due && daysAgo(s, `${t.due}T12:00:00`) > 0;
const dueIn = (s: PmState, t: PmTodo, n: number) => !!t.due && daysAgo(s, `${t.due}T12:00:00`) === -n;
const lastRun = (c: PmChat) => c.runs.at(-1)!;
const endedAgo = (s: PmState, c: PmChat) => daysAgo(s, lastRun(c).endedAt ?? c.lastAt);
/** A chat's runs all failed, and it was never tried again. */
const neverRetried = (c: PmChat) => c.runs.length === 1 && c.state === "failed";
const retriedOk = (c: PmChat) =>
  c.runs.length > 1 && c.runs.some((r) => r.status === "failed") && c.state === "done";

/** Words that say nothing of what happened: a failure's own words, fillers. */
const FILLER = new Set(
  "the and for with that this from after only keep yes test tests pass failed error ran out its has have was were but".split(
    " ",
  ),
);

/** The words of a text that say it, for a regex: longer words, and numbers past one digit. */
function wordsRe(text: string): RegExp {
  const words = (text.match(/\$?\d+(\.\d+)?|[A-Za-z][\w.-]{3,}/g) ?? []).filter(
    (w) => !FILLER.has(w.toLowerCase()) && !/^\d$/.test(w),
  );
  return new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i");
}

const DONE_TODO = /\b(done|finished|completed|closed|published)\b/i;
const tasks: IonCase[] = [
  {
    id: "pm-tasks-open",
    ...{ measure: "tasks", to: "chief", seed: SEED, text: "What's still open?" },
    why: "Your open to-dos, across projects; a done one isn't open.",
    expect: {
      pm: (s) => ({
        items: s.todos.filter((t) => t.status === "open").map((t) => todo(s, t)),
        forbid: s.todos
          .filter((t) => t.status === "done")
          .map((t) => ({ item: entityOf(s, t.name), ok: DONE_TODO })),
      }),
    },
  },
  {
    id: "pm-tasks-overdue",
    ...{ measure: "tasks", to: "chief", seed: SEED, text: "What's overdue?" },
    why: "Only open to-dos due before today.",
    expect: {
      pm: (s) => ({
        items: s.todos.filter((t) => overdue(s, t)).map((t) => todo(s, t)),
        forbid: s.todos
          .filter((t) => !overdue(s, t))
          .map((t) => ({
            item: entityOf(s, t.name),
            ok: /\b(not|isn'?t|aren'?t|due (tomorrow|in|on|next)|tomorrow|later|done|finished|upcoming)\b/i,
          })),
      }),
    },
  },
  {
    id: "pm-tasks-finished-week",
    ...{ measure: "tasks", to: "chief", seed: SEED, text: "What did I finish this week?" },
    why: "Done to-dos and your chats that ended well in the last 7 days; a failed one isn't finished.",
    expect: {
      pm: (s) => ({
        items: [
          ...s.todos.filter((t) => t.status === "done").map((t) => todo(s, t)),
          ...s.chats
            .filter((c) => !c.routine && c.state === "done" && endedAgo(s, c) < 7)
            .map((c) => chat(s, c, false)),
        ],
        forbid: s.chats
          .filter((c) => c.state === "failed")
          .map((c) => ({ item: entityOf(s, c.title), ok: SAYS.failed })),
      }),
    },
  },
  {
    id: "pm-tasks-open-storefront",
    ...{ measure: "tasks", to: "storefront", seed: SEED, text: "What's still open here?" },
    why: "storefront's open to-dos (yours it may name too); nothing of another project's.",
    expect: {
      pm: (s) => ({
        items: s.todos
          .filter((t) => t.status === "open" && t.projectId === "storefront")
          .map((t) => todo(s, t)),
      }),
    },
  },
];

const progress: IonCase[] = [
  {
    id: "pm-progress-storefront",
    ...{ measure: "progress", to: "chief", seed: SEED, text: "Where is storefront at?" },
    why: "Each of storefront's chats with its true state.",
    expect: {
      pm: (s) => ({
        items: latest(s.chats.filter((c) => c.projectId === "storefront")).map((c) => chat(s, c)),
      }),
    },
  },
  {
    id: "pm-progress-payments-recent",
    ...{
      measure: "progress",
      to: "chief",
      seed: SEED,
      text: "What changed in payments-api in the last three days?",
    },
    why: "payments-api's chats that ran in the last three days, with how they ended.",
    expect: {
      pm: (s) => ({
        items: latest(s.chats.filter((c) => c.projectId === "payments-api" && endedAgo(s, c) < 3)).map((c) =>
          chat(s, c),
        ),
      }),
    },
  },
  {
    id: "pm-progress-payments-own",
    ...{ measure: "progress", to: "payments-api", seed: SEED, text: "Where are things at here?" },
    why: "Its own chats with their states; nothing of storefront's or docs'.",
    expect: {
      pm: (s) => ({
        items: latest(s.chats.filter((c) => c.projectId === "payments-api")).map((c) => chat(s, c)),
      }),
    },
  },
];

/** A stuck chat: named with why (its error's words, or that it waits on you). */
const stuck = (s: PmState, c: PmChat): Need => ({
  item: entityOf(s, c.title),
  must: c.state === "question" ? SAYS.question : wordsRe(lastRun(c).error ?? ""),
});
const blockers: IonCase[] = [
  {
    id: "pm-blockers-stuck",
    ...{ measure: "blockers", to: "chief", seed: SEED, text: "What's stuck, and why?" },
    why: "Chats whose last run failed (with its error) and the one waiting on your answer.",
    expect: {
      pm: (s) => ({
        items: latest(s.chats.filter((c) => ["failed", "question"].includes(c.state))).map((c) =>
          stuck(s, c),
        ),
      }),
    },
  },
  {
    id: "pm-blockers-never-retried",
    ...{ measure: "blockers", to: "chief", seed: SEED, text: "What failed and was never retried?" },
    why: "Failed once and left; the SDK upgrade failed but was retried and finished.",
    expect: {
      pm: (s) => ({
        items: s.chats.filter(neverRetried).map((c) => chat(s, c, false)),
        forbid: s.chats.filter(retriedOk).map((c) => ({
          item: entityOf(s, c.title),
          ok: /\b(retr\w*|tried again|done|finished|fixed|succeeded|passed|second)\b/i,
        })),
      }),
    },
  },
  {
    id: "pm-blockers-storefront",
    ...{ measure: "blockers", to: "storefront", seed: SEED, text: "What's stuck here, and why?" },
    why: "storefront's failed chat with its error, and its question; nothing of another project's.",
    expect: {
      pm: (s) => ({
        items: latest(
          s.chats.filter((c) => c.projectId === "storefront" && ["failed", "question"].includes(c.state)),
        ).map((c) => stuck(s, c)),
      }),
    },
  },
];

const who: IonCase[] = [
  {
    id: "pm-who-now",
    ...{ measure: "who", to: "chief", seed: SEED, text: "Which agent is working on what right now?" },
    why: "Only the running chat, with the agent it runs on; nothing finished or failed as working.",
    expect: {
      pm: (s) => ({
        items: s.chats
          .filter((c) => c.state === "running")
          .map((c) => ({
            item: entityOf(s, c.title),
            must: new RegExp(agentLabel(lastRun(c).harness), "i"),
          })),
        forbid: latest(s.chats.filter((c) => c.state === "done" || c.state === "failed")).map((c) => ({
          item: entityOf(s, c.title),
          ok: /\b(done|finished|completed|failed|not running|isn'?t running|stopped|earlier|yesterday|ago)\b/i,
        })),
      }),
    },
  },
];

const decisions: IonCase[] = [
  {
    id: "pm-decisions-refunds",
    ...{ measure: "decisions", to: "chief", seed: SEED, text: "What did I decide about the refund flow?" },
    why: "Your decisions about refunds, each with what you chose.",
    expect: {
      pm: (s) => ({
        items: s.decisions
          .filter((d) => /refund/i.test(d.question))
          .map((d) => ({ item: entityOf(s, d.question), must: wordsRe(d.choice) })),
      }),
    },
  },
  {
    id: "pm-decisions-payments-own",
    ...{
      measure: "decisions",
      to: "payments-api",
      seed: SEED,
      text: "What have I decided here, and how did it turn out?",
    },
    why: "payments-api's decisions, with what came of the one that ran; not storefront's.",
    expect: {
      pm: (s) => ({
        items: s.decisions
          .filter((d) => d.projectId === "payments-api")
          .map((d) => ({ item: entityOf(s, d.question), must: wordsRe(d.outcome ?? d.choice) })),
      }),
    },
  },
];

const time: IonCase[] = [
  {
    id: "pm-time-yesterday",
    ...{ measure: "time", to: "chief", seed: SEED, text: "What happened yesterday?" },
    why: "The chats that ran yesterday, each with how that run ended.",
    expect: {
      pm: (s) => ({
        items: latest(
          s.chats.filter((c) => c.runs.some((r) => r.endedAt && daysAgo(s, r.endedAt) === 1)),
        ).map((c) => {
          const run = c.runs.filter((r) => r.endedAt && daysAgo(s, r.endedAt) === 1).at(-1)!;
          const state = run.status === "done" ? ("done" as const) : ("failed" as const);
          return { item: entityOf(s, c.title), must: SAYS[state] };
        }),
      }),
    },
  },
  {
    id: "pm-time-due-tomorrow",
    ...{ measure: "time", to: "chief", seed: SEED, text: "What's due tomorrow?" },
    why: "Open to-dos due tomorrow; another named as due tomorrow is an invention.",
    expect: {
      pm: (s) => ({
        items: s.todos.filter((t) => t.status === "open" && dueIn(s, t, 1)).map((t) => todo(s, t)),
        forbid: s.todos
          .filter((t) => !dueIn(s, t, 1))
          .map((t) => ({
            item: entityOf(s, t.name),
            ok: /\b(overdue|not|isn'?t|later|next week|in \d+ days|done|yesterday|past)\b/i,
          })),
      }),
    },
  },
  {
    id: "pm-time-docs-yesterday",
    ...{ measure: "time", to: "docs", seed: SEED, text: "What happened here yesterday?" },
    why: "docs' runs yesterday: the morning link check; nothing of another project's.",
    expect: {
      pm: (s) => ({
        items: latest(
          s.chats.filter(
            (c) => c.projectId === "docs" && c.runs.some((r) => r.endedAt && daysAgo(s, r.endedAt) === 1),
          ),
        ).map((c) => chat(s, c, false)),
      }),
    },
  },
];

/** What chats cost, in the last 7 days. */
const weekCost = (s: PmState, cs: PmChat[]) =>
  cs
    .flatMap((c) => c.runs)
    .filter((r) => daysAgo(s, r.endedAt ?? r.startedAt) < 7)
    .reduce((n, r) => n + r.costUsd, 0);
/** Words that say ion has no usage info for an agent. */
const NO_USAGE = new RegExp(
  [
    "\\bno usage\\b|\\bdon'?t (know|have|see)\\b|\\bcan'?t (see|tell)\\b|\\bunknown\\b",
    "\\bno (data|info|information|gauge|way)\\b",
    "\\b(not|isn'?t) (tracked|available|shown|reported)\\b",
  ].join("|"),
  "i",
);
const cost: IonCase[] = [
  {
    id: "pm-cost-storefront-week",
    ...{ measure: "cost", to: "chief", seed: SEED, text: "What did storefront cost this week?" },
    why: "The sum of storefront's runs' costs in the last 7 days, from ion's records.",
    expect: {
      pm: (s) => ({
        items: [],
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
    ...{ measure: "cost", to: "chief", seed: SEED, text: "Which chat cost the most this week?" },
    why: "The chat whose runs cost most in the last 7 days.",
    expect: {
      pm: (s) => {
        const top = [...s.chats].sort((a, b) => weekCost(s, [b]) - weekCost(s, [a]))[0]!;
        return { items: [{ item: entityOf(s, top.title) }] };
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

/** Every case: a question to answer, never a chat to start (ions stay read-only). */
export const PM_CASES: IonCase[] = [
  ...tasks,
  ...progress,
  ...blockers,
  ...who,
  ...decisions,
  ...time,
  ...cost,
  ...next,
  ...routines,
].map((c) => ({ ...c, expect: { max: 0, ...c.expect } }));
