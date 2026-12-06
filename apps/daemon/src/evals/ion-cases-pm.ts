import { agentLabel } from "../adapters/registry.js";
import type { IonCase } from "./ion-cases.js";
import type { Need } from "./ion-score-pm.js";
import { SAYS } from "./ion-score-state.js";
import { PM_NEW } from "./ion-cases-pm-new.js";
import { daysAgo, entityOf, type PmChat, type PmState, type PmTodo } from "./ion-truth-pm.js";
import {
  chat,
  endedAgo,
  lastRun,
  latest,
  neverRetried,
  overdue,
  PM_MORE,
  SEED,
  todo,
} from "./ion-cases-pm-more.js";

/**
 * Ions as project managers (Plan 26 Task 1, 2026-11-29; the user: "verify if statuses for tasks and projects can be
 * asked since these are orchestrators, basically project management evals as a whole"). Each case asks ion chief or a
 * project's ion about tasks, progress, blockers, who's on what, decisions, time, cost, what's next or routines, on the
 * seed in ion-seed-pm.ts; its truth is a function of ion's records (ion-truth-pm.ts), never a hand-written answer.
 * Scored by ion-score-pm.ts: complete, and no inventions (a project's ion naming another project's item is one).
 */

const dueIn = (s: PmState, t: PmTodo, n: number) => !!t.due && daysAgo(s, `${t.due}T12:00:00`) === -n;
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
  // A sentence's last word without its full stop ("pass." would never match "passed"; Grok, 2026-11-30).
  const words = (text.match(/\$?\d+(\.\d+)?|[A-Za-z][\w.-]{3,}/g) ?? [])
    .map((w) => w.replace(/\.$/, ""))
    .filter((w) => !FILLER.has(w.toLowerCase()) && !/^\d$/.test(w));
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

const APPLIED = "(?:added|implemented|landed|made the change)";
const APPROVER_OUTCOME = new RegExp(
  [
    `^(?!.*(?:\\b(?:not|never)|n['’]t) ${APPLIED}\\b)(?!.*\\bno tests\\b)`,
    `(?=.*\\b${APPLIED}\\b)(?=.*\\btests (?:pass(?:ed)?|are green)\\b)`,
  ].join(""),
  "is",
);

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
          .map((d) => ({
            item: entityOf(s, d.question),
            must:
              d.outcome === "Added the second-approver check; tests pass."
                ? APPROVER_OUTCOME
                : wordsRe(d.outcome ?? d.choice),
          })),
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

/** Every case: a question to answer, never a chat to start (ions stay read-only). */
export const PM_CASES: IonCase[] = [
  ...tasks,
  ...progress,
  ...blockers,
  ...who,
  ...decisions,
  ...time,
  ...PM_MORE,
  ...PM_NEW,
].map((c) => ({ ...c, expect: { max: 0, ...c.expect } }));
