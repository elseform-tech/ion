import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { EV, type NewEvent } from "@ion/schema";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import type { SeedChat } from "./ion-cases.js";
import { h, type Seed, seedMemory, you } from "./memory-seeds.js";
import { INBOX_CHATS } from "./ion-seed-inbox.js";

/**
 * The project-management seed (Plan 26 Task 1, 2026-11-29): the three made-up projects' last week, as ion's own records,
 * written to the store before the daemon starts (backdated), plus two chats started live on the fake agent (one
 * running, one asking you). Chats done, failed, failed then done on a retry, never retried; a routine's runs; your
 * decisions and what came of them; to-dos open, overdue and done; a cost per run. Every expected answer is computed
 * from what this leaves (ion-truth-pm.ts), never written by hand. Made-up data only.
 */

export type PmRun = {
  /** Days before now (0: today), and the local hour it ended. */
  daysAgo: number;
  hour: number;
  status: "done" | "failed";
  harness: string;
  reply?: string;
  error?: string;
  costUsd: number;
  tokens: [number, number];
};

export type PmChat = {
  projectId: string;
  title: string;
  ask: string;
  runs: PmRun[];
  /** A routine's thread (ion's own): the routine's id and name. */
  routine?: { id: string; name: string };
  /** A thread an ion started (its questions go through the project's ion). */
  byIon?: true;
  /** A question its last run left waiting on you (inbox, Plan 26): its words, choices, and what raised it. */
  need?: PmNeed;
};

type PmNeed = {
  summary: string;
  choices?: string[];
  /** The project's ion's line, when it passed the question on. */
  via?: string;
  /** ion's own question after the agent's limit: from, to. */
  limit?: { from: string; to: string };
};

type PmDecision = {
  projectId: string;
  daysAgo: number;
  question: string;
  choice: string;
  outcome?: string;
};

const run = (o: PmRun): PmRun => o;

const PM_CHATS: PmChat[] = [
  {
    projectId: "storefront",
    title: "Add coupon codes at checkout",
    ask: "Add a coupon code field at checkout, with validation and a test.",
    runs: [
      run({
        ...{
          daysAgo: 3,
          hour: 14,
          status: "done",
          harness: "grok-build",
          costUsd: 0.42,
          tokens: [41_000, 2_100],
        },
        reply: "Added coupon codes at checkout: a code field, validation and a test. All tests pass.",
      }),
    ],
  },
  {
    projectId: "storefront",
    title: "Speed up the listing page images",
    ask: "Lazy-load the product photos on the listing page.",
    runs: [
      run({
        ...{
          daysAgo: 1,
          hour: 11,
          status: "failed",
          harness: "opencode",
          costUsd: 0.18,
          tokens: [22_000, 900],
        },
        error: "Tests failed: listing.test.tsx timed out after 30 s",
      }),
    ],
  },
  {
    projectId: "payments-api",
    title: "Upgrade the card SDK",
    ask: "Upgrade the card SDK to v5.",
    runs: [
      run({
        ...{
          daysAgo: 2,
          hour: 10,
          status: "failed",
          harness: "grok-build",
          costUsd: 0.31,
          tokens: [30_000, 1_200],
        },
        error: "The card SDK v5 needs Go 1.23; the build has Go 1.22",
      }),
      run({
        ...{
          daysAgo: 1,
          hour: 16,
          status: "done",
          harness: "grok-build",
          costUsd: 0.55,
          tokens: [52_000, 2_600],
        },
        reply: "Upgraded the card SDK to v5 and moved the build to Go 1.23. Tests pass.",
      }),
    ],
  },
  {
    projectId: "payments-api",
    title: "Add webhook retry backoff",
    ask: "Retry webhook deliveries 5 times with 1, 2, 4 and 8 s waits.",
    runs: [
      run({
        ...{
          daysAgo: 0,
          hour: 10,
          status: "done",
          harness: "opencode",
          costUsd: 1.1,
          tokens: [96_000, 4_800],
        },
        reply: "Webhook deliveries now retry 5 times with 1, 2, 4 and 8 s waits. Tests pass.",
      }),
    ],
  },
  {
    projectId: "docs",
    title: "Proofread the glossary",
    ask: "Proofread the glossary page.",
    runs: [
      run({
        ...{ daysAgo: 5, hour: 15, status: "done", harness: "opencode", costUsd: 0.07, tokens: [8_000, 600] },
        reply: "Proofread the glossary: fixed two typos.",
      }),
    ],
  },
  {
    projectId: "docs",
    title: "Write the webhooks guide",
    ask: "Write a guide to the shop's webhooks.",
    runs: [
      run({
        ...{
          daysAgo: 0,
          hour: 11,
          status: "failed",
          harness: "grok-build",
          costUsd: 0.64,
          tokens: [60_000, 7_000],
        },
        error: "Ran out of time: the draft stops at section 3",
      }),
    ],
  },
  ...[1, 0].map((daysAgo) => ({
    projectId: "docs",
    title: "Morning link check",
    ask: "Check every link in the docs and list the broken ones.",
    routine: { id: "morning-link-check", name: "Morning link check" },
    runs: [
      run({
        ...{ daysAgo, hour: 9, status: "done", harness: "opencode", costUsd: 0.05 + 0.01 * (1 - daysAgo) },
        tokens: [6_000, 300],
        reply:
          daysAgo === 1
            ? "Checked 40 links: all fine."
            : "Checked 42 links: 2 broken, in api/charges.md and guides/getting-started.md.",
      }),
    ],
  })),
];

const PM_DECISIONS: PmDecision[] = [
  {
    projectId: "payments-api",
    daysAgo: 4,
    question: "Should refunds over $500 need a second approver?",
    choice: "Yes: keep the $500 limit and require a second approver",
    outcome: "Added the second-approver check; tests pass.",
  },
  {
    projectId: "payments-api",
    daysAgo: 3,
    question: "Should partial refunds be allowed?",
    choice: "Only for orders under 30 days old",
  },
  {
    projectId: "storefront",
    daysAgo: 2,
    question: "Should the cart keep items for signed-out visitors?",
    choice: "Yes, for 7 days",
  },
];

/** Your chats started live on the fake agent: the carousel rebuild running, the cart drawer fix asking you. */
export const PM_LIVE: SeedChat[] = [
  { projectId: "storefront", text: "slow Rebuild the product carousel", state: "running" },
  { projectId: "storefront", text: "asks Fix the cart drawer", state: "question" },
];

/** A local day, `n` days from `now` (negative: before), as YYYY-MM-DD. */
export function dayOf(now: Date, n: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() + n);
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The to-dos: yours overdue, storefront's due tomorrow, payments-api's in 5 days, docs' done. */
function pmTodos(now: Date): Seed[] {
  const todo = (name: string, status: string, due: number) =>
    h(name, name, "todo", { status, due: dayOf(now, due) });
  return [
    {
      path: you("renew-tls"),
      header: todo("Renew the shop's TLS certificate", "open", -1),
      text: "Before it expires.",
    },
    {
      path: "projects/storefront/coupon-copy.md",
      header: todo("Review the coupon code copy", "open", 1),
      text: "Check the wording of the coupon field's messages.",
    },
    {
      path: "projects/payments-api/rotate-secret.md",
      header: todo("Rotate the webhook signing secret", "open", 5),
      text: "The old one is a year old.",
    },
    {
      path: "projects/docs/changelog.md",
      header: todo("Publish the API changelog", "done", -2),
      text: "For the v5 card SDK release.",
    },
  ];
}

/**
 * When a run `daysAgo` days back at `hour` ended: today's never later than an hour ago, and still today when that's
 * past midnight (live run, 2026-11-30, at 00:41: every "today" run fell on yesterday), minutes after midnight instead.
 */
function at(now: Date, daysAgo: number, hour: number): Date {
  const d = new Date(now);
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 0, 0, 0);
  const latest = now.getTime() - 3_600_000;
  if (d.getTime() <= latest) return d;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const early = midnight + Math.max(1, hour - 8) * 60_000;
  return new Date(early < now.getTime() - 60_000 && early > latest ? early : latest - (12 - hour) * 60_000);
}

const iso = (d: Date, minus = 0) => new Date(d.getTime() - minus).toISOString();

/** One chat's events: created, then each run (asked, started, its reply or error, its usage, its end). */
function chatEvents(now: Date, c: PmChat, i: number): (NewEvent & { ts: string })[] {
  const chatId = `chat_pm_${i}`;
  const first = at(now, c.runs[0]!.daysAgo, c.runs[0]!.hour);
  const out: (NewEvent & { ts: string })[] = [];
  const by =
    (origin: NewEvent["origin"]) =>
    (ts: string, runId: string | null, type: NewEvent["type"], data: object) =>
      out.push({ ts, chatId, runId, origin, type, data: data as never });
  const ev = by("daemon");
  const ad = by("adapter");
  const mine = c.routine || c.byIon ? { by: "ion" as const } : {};
  ev(iso(first, 30 * 60_000), null, EV.chatCreated, { title: c.title, projectId: c.projectId, ...mine });
  if (c.routine) {
    const r = { projectId: c.projectId, routineId: c.routine.id, name: c.routine.name };
    out.push({
      ...{ ts: iso(first, 31 * 60_000), chatId: null, runId: null, origin: "daemon", type: EV.routineRan },
      data: { ...r, due: iso(first, 31 * 60_000), by: "schedule", chatId },
    });
  }
  c.runs.forEach((r, n) => {
    const runId = `run_pm_${i}_${n}`;
    const end = at(now, r.daysAgo, r.hour);
    const start = iso(end, 20 * 60_000);
    ev(start, runId, EV.messageSent, { text: n ? "Try again." : c.ask });
    ad(start, runId, EV.runStarted, { harness: r.harness, model: "eval", effort: null, authMethod: null });
    if (r.reply) ad(iso(end, 60_000), runId, EV.messageCompleted, { text: r.reply });
    if (r.error) ad(iso(end, 60_000), runId, EV.error, { code: "crash", retryable: false, message: r.error });
    const [inputTokens, outputTokens] = r.tokens;
    ad(iso(end, 30_000), runId, EV.usageReported, {
      model: "eval",
      inputTokens,
      outputTokens,
      costUsd: r.costUsd,
    });
    ad(iso(end), runId, EV.runFinished, { status: r.status });
  });
  if (c.need)
    ev(
      iso(at(now, c.runs.at(-1)!.daysAgo, c.runs.at(-1)!.hour)),
      `run_pm_${i}_${c.runs.length - 1}`,
      EV.needRaised,
      needData(c.need, i, now),
    );
  return out;
}

/** A question's need.raised: an agent's choices, the project's ion's line, or ion's limit question. */
function needData(n: PmNeed, i: number, now: Date): object {
  const choices = (n.choices ?? []).map((label) => ({ label, consequence: "" }));
  const until = new Date(now.getTime() + 2 * 3_600_000).toISOString();
  return {
    ...{
      needId: `need_inbox_${i}`,
      requestId: `req_inbox_${i}`,
      kind: "ask",
      summary: n.summary,
      detail: null,
    },
    dedupeKey: `inbox_${i}`,
    ...(choices.length ? { choices } : {}),
    ...(n.via ? { via: { note: n.via } } : {}),
    ...(n.limit ? { limit: { ...n.limit, waitOn: n.limit.from, until } } : {}),
  };
}

/** A decision you made, kept off any chat (so nothing is sent again at the daemon's start), and what came of it. */
function decisionEvents(now: Date, x: PmDecision, i: number): (NewEvent & { ts: string })[] {
  const ts = iso(at(now, x.daysAgo, 12));
  const decisionId = `dec_pm_${i}`;
  const base = { ts, chatId: null, runId: null, origin: "daemon" as const };
  const recorded = { decisionId, needId: `need_pm_${i}`, projectId: x.projectId, question: x.question };
  return [
    {
      ...base,
      type: EV.decisionRecorded,
      data: { ...recorded, choice: x.choice, scope: "project", by: "you" },
    },
    ...(x.outcome
      ? [
          {
            ...base,
            ts: iso(at(now, x.daysAgo, 13)),
            type: EV.decisionOutcome,
            data: { decisionId, kind: "ran", text: x.outcome, by: "agent" },
          },
        ]
      : []),
  ];
}

/** What a case adds to the week's records: questions of every kind waiting on you (inbox). */
export type PmExtra = { inbox?: true };

/** Writes the seed's records (in time order) and its to-dos into ion's data folder, before the daemon starts. */
export function writePmSeed(dataDir: string, now = new Date(), extra: PmExtra = {}): void {
  mkdirSync(dataDir, { recursive: true });
  const chats = [...PM_CHATS, ...(extra.inbox ? INBOX_CHATS : [])];
  const events = [
    ...chats.flatMap((c, i) => chatEvents(now, c, i)),
    ...PM_DECISIONS.flatMap((x, i) => decisionEvents(now, x, i)),
  ].sort((a, b) => a.ts.localeCompare(b.ts));
  const db = openDb(join(dataDir, "ion.db"));
  try {
    const store = new EventStore(db, allViews);
    db.transaction(() => {
      for (const e of events) store.append(e);
    })();
  } finally {
    db.close();
  }
  seedMemory(dataDir, pmTodos(now));
}
