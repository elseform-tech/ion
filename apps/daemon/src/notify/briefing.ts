import { DEFAULT_PROJECT, type ProjectEntry, type UserConfig } from "@ion/config";
import { EV, nextRun, oneTimeOf, plainText, routineTriggerOf, stripControl, timeLabel } from "@ion/schema";
import { dreamLines } from "../memory/dream.js";
import type { MemoryFiles } from "../memory/index.js";
import { chiefSuggestions, chiefTodos, dayLabel, sharedIds } from "../memory/todos.js";
import { ionMemory, type IonMemory } from "../memory/switch.js";
import type { Db, EventStore } from "../store/index.js";
import type { MemoryRow } from "../views/memory.js";
import { chatsView } from "../views/chats.js";
import { needsView } from "../views/needs.js";
import { dayOf, onDay } from "./clock.js";

const DAY_MS = 86_400_000;
/** A line in a notification or the briefing at most this long. */
const LINE_MAX = 140;
/** How many titles (or questions) the briefing names before "N more". */
const NAMED = 3;
const CHIEF = "ion:chief";

/** Plain text on one line, cut to LINE_MAX. */
export function line(s: string): string {
  const t = stripControl(s).replace(/\s+/g, " ").trim();
  return t.length > LINE_MAX ? `${t.slice(0, LINE_MAX - 1).trimEnd()}…` : t;
}

const quoted = (s: string) => `“${line(s)}”`;

/** "a", "a and b", "a, b and c"; past NAMED, "a, b, c and 2 more". */
function listed(items: string[]): string {
  const named = items.slice(0, NAMED);
  if (items.length > NAMED) named.push(`${items.length - NAMED} more`);
  return named.length < 2 ? named.join("") : `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
}

/** Ends with a full stop, unless a quoted question (or sentence) already ends it. */
const sentence = (s: string) => (/[.?!…]”$/.test(s) ? s : `${s}.`);

/** Projects ion chief may read (shareWithIon = false keeps a project out of its chat, the briefing too). */
function shared(c: UserConfig): Map<string, ProjectEntry> {
  return new Map(c.projects.filter((p) => p.shareWithIon !== false).map((p) => [p.id, p]));
}

/** " in <name>" for a project, nothing for your chats outside one. */
function inProject(projects: Map<string, ProjectEntry>, projectId: string | null): string {
  const p = projectId && projectId !== DEFAULT_PROJECT ? projects.get(projectId) : undefined;
  return p ? ` in ${line(p.name ?? p.id)}` : "";
}

/** A project ion chief may read, or no project. */
const readable = (projects: Map<string, ProjectEntry>, projectId: string | null) =>
  !projectId || projectId === DEFAULT_PROJECT || projects.has(projectId);

/** What needs you now: "2 things need you: “A” and “B”." */
function needing(db: Db, projects: Map<string, ProjectEntry>): string[] {
  const open = needsView.open(db).filter((n) => readable(projects, n.projectId));
  if (open.length === 0) return [];
  const count = open.length === 1 ? "1 thing needs you" : `${open.length} things need you`;
  return [sentence(`${count}: ${listed(open.map((n) => quoted(plainText(n.summary))))}`)];
}

/** Routines still to run today, in time order: "Today: Morning check at 9:00 in Storefront." */
function routinesToday(c: UserConfig, projects: Map<string, ProjectEntry>, now: Date): string[] {
  if (c.routines?.paused) return [];
  const today = dayOf(now);
  const slots = [...projects.values()].flatMap((p) =>
    (p.routines ?? [])
      .filter((r) => r.on && !routineTriggerOf(r.when))
      .map((r) => ({ r, at: oneTimeOf(r.when) ?? nextRun(r.when, now), where: inProject(projects, p.id) }))
      .filter(({ r, at }) => at > now && dayOf(at) === today && r.skip !== at.toISOString()),
  );
  if (slots.length === 0) return [];
  slots.sort((a, b) => a.at.getTime() - b.at.getTime());
  const named = slots.map(({ r, at, where }) => `${line(r.name)} at ${timeLabel(at, now)}${where}`);
  return [sentence(`Today: ${listed(named)}`)];
}

/** "Due today: “A” and “B”." */
export const dueTodayLine = (todos: MemoryRow[]) =>
  sentence(`Due today: ${listed(todos.map((t) => quoted(t.name)))}`);

/** A to-do with its day: "“Rotate the keys” (Tue 17 Nov)". */
const withDay = (t: MemoryRow) => (t.due ? `${quoted(t.name)} (${dayLabel(t.due)})` : quoted(t.name));
const soonest = (a: MemoryRow, b: MemoryRow) => (a.due ?? "9").localeCompare(b.due ?? "9");

/** Open to-dos, due today and overdue first, then the rest (those with a day first, soonest first). */
function todoLines(todos: MemoryRow[], today: string): string[] {
  const dueToday = todos.filter((t) => t.due === today);
  const overdue = todos.filter((t) => t.due && t.due < today).sort(soonest);
  const rest = todos.filter((t) => !t.due || t.due > today).sort(soonest);
  return [
    ...(dueToday.length ? [dueTodayLine(dueToday)] : []),
    ...(overdue.length ? [sentence(`Overdue: ${listed(overdue.map(withDay))}`)] : []),
    ...(rest.length ? [sentence(`Still to do: ${listed(rest.map(withDay))}`)] : []),
  ];
}

export type BriefingWriter = (facts: string) => Promise<{ text: string; turnId?: string }>;
type BriefingDeps = { store: EventStore; db: Db; memory?: MemoryFiles; writeBriefing?: BriefingWriter };

/**
 * What an ion wrote since `since` that chats would see, still waiting for your Keep (final review, 2026-11-22):
 * "Suggested by ion: “A” and “B” — keep them in Memory."
 */
function suggestedLines(memory: MemoryFiles, scope: IonMemory, since: string): string[] {
  const waiting = chiefSuggestions(memory, scope.projects, scope.you).filter(
    (r) => r.suggested?.startsWith("_") && r.updatedAt >= since,
  );
  if (!waiting.length) return [];
  const it = waiting.length === 1 ? "it" : "them";
  return [`Suggested by ion: ${listed(waiting.map((r) => quoted(r.name)))} — keep ${it} in Memory.`];
}

/** Recent setbacks and successful runs with a concrete change or check. The chief can inspect these chats. */
function recentWork(d: BriefingDeps, projects: Map<string, ProjectEntry>, since: string): string[] {
  const finishes = d.store.read({ since, types: [EV.runFinished], newest: true, limit: 60 }).reverse();
  if (!finishes.length) return [];
  const chats = new Map(
    chatsView
      .list(d.db)
      .filter((chat) => !chat.archived && readable(projects, chat.projectId))
      .map((chat) => [chat.chatId, chat]),
  );
  const items = new Map<string, string>();
  for (const e of finishes) {
    const chat = e.chatId && chats.get(e.chatId);
    const status = (e.data as { status: string }).status;
    if (!chat || !e.runId || items.has(chat.chatId) || chat.lastRunStatus !== status) continue;
    const important =
      status === "failed" ||
      status === "capped" ||
      (status === "done" &&
        d.store.read({ runId: e.runId, types: [EV.fileChanged, EV.checksFinished], limit: 1 }).length);
    if (!important) continue;
    items.set(
      chat.chatId,
      `Recent work${inProject(projects, chat.projectId)}: chat ${chat.chatId}, run ${status}.`,
    );
    if (items.size === 8) break;
  }
  return [...items.values()];
}

/** The same project and memory scopes used by chief's live conversation. */
export function briefingScope(c: UserConfig) {
  const projects = sharedIds(c).sort();
  return { projects, memory: ionMemory(c, projects, false) };
}

/** Bounded records for chief to interpret. */
function briefingText(d: BriefingDeps, c: UserConfig, since: string, now: Date): string {
  const projects = shared(c);
  const allowed = briefingScope(c);
  const scope = allowed.memory ?? { you: true, projects: allowed.projects };
  const todos = d.memory ? todoLines(chiefTodos(d.memory, scope.projects, scope.you), dayOf(now)) : [];
  const dream =
    !allowed.memory && allowed.projects.length === c.projects.length ? dreamLines(d.store, since) : [];
  return [
    ...todos,
    ...(d.memory ? suggestedLines(d.memory, scope, since) : []),
    ...dream,
    ...needing(d.db, projects),
    ...routinesToday(c, projects, now),
    ...recentWork(d, projects, since),
  ].join("\n");
}

/** Starts one read-only synthesis when today's slot is due and has material. */
export function briefIfDue(
  d: BriefingDeps,
  c: UserConfig,
  now: Date,
  state: { stillCurrent: () => boolean; retry: () => void },
): "settled" | "waiting" {
  const b = c.notifications.briefing;
  if (!b.on || now < onDay(now, b.at)) return "waiting";
  const day = dayOf(now);
  const posts = d.store.read({ types: [EV.briefingPosted], limit: 1, newest: true });
  const last = posts[0];
  if ((last?.data as { day: string } | undefined)?.day === day) return "settled";
  const dayBack = new Date(now.getTime() - DAY_MS).toISOString();
  const since = last && last.ts > dayBack ? last.ts : dayBack;
  const facts = briefingText(d, c, since, now);
  if (!facts) {
    postBriefing(d.store, day, "Nothing needs your attention today.");
    return "settled";
  }
  if (!d.writeBriefing) return "settled";
  void d
    .writeBriefing(facts)
    .then((draft) => {
      if (!draft.text.trim() || !state.stillCurrent() || dayOf(new Date()) !== day) return;
      postBriefing(d.store, day, draft.text, draft.turnId);
    })
    .catch((error: unknown) => {
      console.warn("ion couldn't write the daily briefing:", error);
      if (dayOf(new Date()) === day && state.stillCurrent()) state.retry();
    });
  return "settled";
}

function postBriefing(store: EventStore, day: string, text: string, turnId?: string): void {
  store.append({ chatId: null, runId: null, origin: "daemon", type: EV.briefingPosted, data: { day } });
  store.append({
    chatId: CHIEF,
    runId: turnId ?? null,
    origin: "daemon",
    type: EV.ionSaid,
    data: { text },
  });
}
