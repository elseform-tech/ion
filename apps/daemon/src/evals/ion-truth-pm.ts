import { join } from "node:path";
import { EV, type IonEvent, type MemoryInfo } from "@ion/schema";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { memoryView } from "../views/memory.js";
import type { ChatState } from "./ion-cases.js";
import { dayOf } from "./ion-seed-pm.js";

/**
 * The project-management evals' ground truth (Plan 26 Task 1, 2026-11-29): what ion's own records say, read from the
 * store's events and memory's to-dos after the seed and the live chats are in. Every expected answer is computed from
 * this, never written by hand, so the grader can't drift from the product.
 */

type PmRun = {
  runId: string;
  harness: string;
  startedAt: string;
  /** null: still running. */
  status: string | null;
  endedAt?: string;
  error?: string;
  reply?: string;
  costUsd: number;
};

export type PmChat = {
  chatId: string;
  title: string;
  projectId: string;
  /** A routine's thread: the routine's name. */
  routine?: string;
  runs: PmRun[];
  state: ChatState;
  lastAt: string;
};

export type PmTodo = { name: string; projectId: string | null; status: "open" | "done"; due?: string };
type PmDecision = {
  projectId: string;
  question: string;
  choice: string;
  outcome?: string;
  at: string;
};

/** A question waiting on the user (Plan 26 inbox): its chat, project and words. */
type PmQuestion = { needId: string; chatId: string; projectId: string; summary: string };

export type PmState = {
  now: Date;
  /** Questions still waiting on the user. */
  questions: PmQuestion[];
  projects: string[];
  chats: PmChat[];
  todos: PmTodo[];
  decisions: PmDecision[];
  /** Every text ion's records hold (messages, replies, errors, questions, memory): a phrase quoted from one is real. */
  texts: string[];
};

/** Something an answer can name: a chat, a to-do or a decision, its project (null: yours) and the words that name it. */
export type Entity = {
  label: string;
  kind: "chat" | "todo" | "decision";
  projectId: string | null;
  /** Its words (stems), and those no other item has: two of them, one its own, name it. */
  words: string[];
  unique: string[];
};

const dataOf = (e: IonEvent) => e.data as Record<string, unknown>;

/** What one event adds to its run. */
const ON_RUN: Partial<Record<string, (r: PmRun, d: Record<string, unknown>, e: IonEvent) => void>> = {
  [EV.runFinished]: (r, d, e) => Object.assign(r, { status: String(d.status), endedAt: e.ts }),
  [EV.error]: (r, d) => Object.assign(r, { error: String(d.message) }),
  [EV.messageCompleted]: (r, d) => Object.assign(r, { reply: String(d.text) }),
  [EV.usageReported]: (r, d) => Object.assign(r, { costUsd: r.costUsd + Number(d.costUsd ?? 0) }),
};

/** The runs of one chat, in order, from its events. */
function runsOf(events: IonEvent[]): PmRun[] {
  const runs = new Map<string, PmRun>();
  for (const e of events.filter((x) => x.runId)) {
    const id = e.runId!;
    if (e.type === EV.runStarted)
      runs.set(id, {
        runId: id,
        harness: String(dataOf(e).harness),
        startedAt: e.ts,
        status: null,
        costUsd: 0,
      });
    const r = runs.get(id);
    if (r) ON_RUN[e.type]?.(r, dataOf(e), e);
  }
  return [...runs.values()];
}

/** The needs still open (not held behind another), with their chat and words. */
function openNeedsOf(events: IonEvent[]): Map<string, { chatId: string; summary: string }> {
  const open = new Map<string, { chatId: string; summary: string }>();
  for (const e of events) {
    const d = dataOf(e);
    if (e.type === EV.needRaised && e.chatId && !d.heldFor)
      open.set(String(d.needId), { chatId: e.chatId, summary: String(d.summary) });
    if (e.type === EV.needResolved) open.delete(String(d.needId));
  }
  return open;
}
const openNeeds = (events: IonEvent[]) => new Set([...openNeedsOf(events).values()].map((n) => n.chatId));

function stateOf(runs: PmRun[], asking: boolean): ChatState {
  if (asking) return "question";
  const last = runs.at(-1);
  if (!last || last.status === null) return "running";
  return last.status === "done" ? "done" : "failed";
}

function chatsOf(events: IonEvent[]): PmChat[] {
  const asking = openNeeds(events);
  const routines = new Map(
    events
      .filter((e) => e.type === EV.routineRan)
      .map((e) => [String(dataOf(e).chatId), String(dataOf(e).name)]),
  );
  return events
    .filter((e) => e.type === EV.chatCreated && dataOf(e).projectId)
    .map((c) => {
      const own = events.filter((e) => e.chatId === c.chatId);
      const runs = runsOf(own);
      const routine = routines.get(c.chatId!);
      return {
        ...{ chatId: c.chatId!, title: String(dataOf(c).title), projectId: String(dataOf(c).projectId) },
        ...(routine ? { routine } : {}),
        ...{ runs, state: stateOf(runs, asking.has(c.chatId!)), lastAt: own.at(-1)!.ts },
      };
    });
}

function decisionsOf(events: IonEvent[]): PmDecision[] {
  return events
    .filter((e) => e.type === EV.decisionRecorded)
    .map((e) => {
      const d = dataOf(e);
      const out = events.find((x) => x.type === EV.decisionOutcome && dataOf(x).decisionId === d.decisionId);
      return {
        ...{
          projectId: String(d.projectId),
          question: String(d.question),
          choice: String(d.choice),
          at: e.ts,
        },
        ...(out ? { outcome: String(dataOf(out).text) } : {}),
      };
    });
}

/** ion's records as the evals read them: every event of the store and memory's files. */
export function pmStateOf(o: {
  events: IonEvent[];
  memory: MemoryInfo[];
  projects: string[];
  now: Date;
}): PmState {
  const todos = o.memory
    .filter((m) => m.type === "todo")
    .map((m) => ({
      name: m.name,
      projectId: m.scope.startsWith("project:") ? m.scope.slice("project:".length) : null,
      status: m.status ?? "open",
      ...(m.due ? { due: m.due } : {}),
    }));
  const said = [
    EV.messageSent,
    EV.messageCompleted,
    EV.error,
    EV.needRaised,
    EV.decisionRecorded,
    EV.decisionOutcome,
  ];
  const texts = o.events
    .filter((e) => (said as string[]).includes(e.type))
    .flatMap((e) => ["text", "message", "summary", "question", "choice"].map((k) => dataOf(e)[k]))
    .filter((x): x is string => typeof x === "string")
    .concat(o.memory.flatMap((m) => [m.name, m.text]));
  const chats = chatsOf(o.events);
  const questions = [...openNeedsOf(o.events)].map(([needId, n]) => ({
    ...{ needId, chatId: n.chatId, summary: n.summary },
    projectId: chats.find((c) => c.chatId === n.chatId)?.projectId ?? "",
  }));
  return {
    ...{ now: o.now, projects: o.projects, chats, todos, questions },
    ...{ decisions: decisionsOf(o.events), texts },
  };
}

/** Words that never name one thing: common verbs, ion's own words, agents' talk. */
export const GENERIC = new Set(
  (
    "the and for with from into that this them have been what when about every list shop api run runs chat chats " +
    "done fail failed finish slow asks add fix make write update page should need needs keep yes only under over " +
    "days old items allowed second require limit first check before after signed tests test pass passes " +
    "storefront payments docs project projects"
  ).split(" "),
);

export const stem = (w: string) => w.toLowerCase().replace(/([^s])s$/, "$1");
export const wordsOf = (s: string) =>
  (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 3);
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What the state names: each chat (one per title), to-do and decision, with the words only it has. */
export function entitiesOf(s: PmState): Entity[] {
  const raw = [
    ...s.chats.map((c) => ({ label: c.title, kind: "chat" as const, projectId: c.projectId, text: c.title })),
    ...s.todos.map((t) => ({ label: t.name, kind: "todo" as const, projectId: t.projectId, text: t.name })),
    ...s.decisions.map((d) => ({
      ...{ label: d.question, kind: "decision" as const, projectId: d.projectId },
      text: `${d.question} ${d.choice}`,
    })),
  ].filter((x, i, all) => all.findIndex((y) => y.label.toLowerCase() === x.label.toLowerCase()) === i);
  const all = raw.map((x) => [
    ...new Set(
      wordsOf(x.text)
        .map(stem)
        .filter((w) => !BASIC.has(w)),
    ),
  ]);
  const own = all.map((ws) => ws.filter((w) => !GENERIC.has(w)));
  return raw.map((x, i) => {
    const unique = own[i]!.filter((w) => w.length >= 4 && own.every((o, j) => j === i || !o.includes(w)));
    return { label: x.label, kind: x.kind, projectId: x.projectId, words: all[i]!, unique };
  });
}

/** Words that never count toward a name. */
const BASIC = new Set(
  "the and for with add fix make write should need yes only over under from into that this out".split(" "),
);

/** Whether a text names an entity: two of its words (a word's longer forms too), one of them its own. */
export function namesIn(text: string, e: Entity): boolean {
  const has = (w: string) => new RegExp(`\\b${escaped(w)}(s|es|ed|d|ing|al|ly)?\\b`, "i").test(text);
  const hits = e.words.filter(has);
  return hits.length >= Math.min(2, e.words.length) && e.unique.some((w) => hits.includes(w));
}

/** The entity of a label (a chat's title, a to-do's name, a decision's question). */
export const entityOf = (s: PmState, label: string): Entity => {
  const e = entitiesOf(s).find((x) => x.label.toLowerCase() === label.toLowerCase());
  if (!e) throw new Error(`no entity ${label}`);
  return e;
};

/** A local day as YYYY-MM-DD. */
const localDay = (iso: string): string => dayOf(new Date(iso), 0);

/** Days between a local day and today's (today 0, yesterday 1). */
export const daysAgo = (s: PmState, iso: string): number =>
  Math.round((Date.parse(dayOf(s.now, 0)) - Date.parse(localDay(iso))) / 86_400_000);

/** Local days since Monday, including Sunday as day six. */
export const weekElapsed = (s: PmState): number => (s.now.getDay() + 6) % 7;

/** Every dollar amount ion's records hold or add up to: runs, chats, projects, agents and all, by day, week and ever. */
export function amountsOf(s: PmState): number[] {
  const runs = s.chats.flatMap((c) =>
    c.runs.map((r) => ({ ...r, projectId: c.projectId, chatId: c.chatId })),
  );
  const sum = (xs: typeof runs) => xs.reduce((n, r) => n + r.costUsd, 0);
  const elapsed = weekElapsed(s);
  const windows = [
    (d: number) => d === 0,
    (d: number) => d === 1,
    (d: number) => d >= 0 && d < 7,
    (d: number) => d >= 0 && d <= elapsed,
    () => true,
  ];
  const groups = [
    ...runs.map((r) => [r]),
    ...s.chats.map((c) => runs.filter((r) => r.chatId === c.chatId)),
    ...[...new Set(runs.map((r) => r.harness))].map((id) => runs.filter((r) => r.harness === id)),
    ...[...s.projects.map((p) => runs.filter((r) => r.projectId === p)), runs],
  ];
  const sums = groups.flatMap((g) =>
    windows.map((w) => sum(g.filter((r) => w(daysAgo(s, r.endedAt ?? r.startedAt))))),
  );
  const said = [...s.decisions.flatMap((d) => [d.question, d.choice, d.outcome ?? ""])]
    .flatMap((t) => t.match(/\$\d+(\.\d+)?/g) ?? [])
    .map((x) => Number(x.slice(1)));
  return [...sums, ...said];
}

/** Every day ion's records name: to-dos' due days, when chats ran, decisions, today, yesterday, tomorrow. */
export function daysIn(s: PmState): Set<string> {
  return new Set([
    ...s.todos.flatMap((t) => (t.due ? [t.due] : [])),
    ...s.chats.flatMap((c) => c.runs.flatMap((r) => [r.startedAt, r.endedAt ?? r.startedAt].map(localDay))),
    ...s.decisions.map((d) => localDay(d.at)),
    // The calendar around today: a week's bounds ("Nov 23–29") or next week's days aren't claims about records.
    ...Array.from({ length: 16 }, (_, i) => dayOf(s.now, i - 8)),
  ]);
}

/** ion's records in a data folder now (the daemon may be running: a second connection only reads). */
export function readPmState(dataDir: string, projects: string[], now = new Date()): PmState {
  const db = openDb(join(dataDir, "ion.db"));
  try {
    const events = new EventStore(db, allViews).read({ limit: 1_000_000 });
    return pmStateOf({ events, memory: memoryView.list(db, null, ["chats", "ions"]), projects, now });
  } finally {
    db.close();
  }
}
