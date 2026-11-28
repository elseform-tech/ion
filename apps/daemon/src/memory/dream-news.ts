import { statSync } from "node:fs";
import { join } from "node:path";
import { EV, type MemoryBy } from "@ion/schema";
import { dayOf } from "../notify/clock.js";
import type { Db, EventStore } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { DREAM_ION } from "./dream-rules.js";
import type { MemoryFiles } from "./index.js";

/**
 * Whether a night's dream has anything to tidy in a scope (Plan 22 Task 4, Review Focus 4): decided from events and
 * the files on disk, never guessed. A scope is yours ("you") or a project's (its id).
 */

const DAY_MS = 86_400_000;
/** A scope with nothing new still gets a dream once a week (a date in it may have passed in words ion can't read). */
const WEEK_MS = 7 * DAY_MS;
const ISO_DAY = /\b(\d{4}-\d{2}-\d{2})\b/g;

type Deps = { store: EventStore; db: Db; memory: MemoryFiles };
type Dreamed = { status: string; ran?: string[] };

/** A pass's scope: yours, or its project's id. */
export const scopeOf = (project?: string | null): string => project ?? "you";
const folderOf = (scope: string) => (scope === "you" ? "you/" : `projects/${scope}/`);
const byDream = (by: MemoryBy) => by !== "you" && "ion" in by && by.ion === DREAM_ION;

/** The dreams that ended well, oldest first: when each started and ended, and the scopes it ran (none: every scope). */
function doneDreams(store: EventStore): { at: string; end: string; ran: string[] | null }[] {
  const out: { at: string; end: string; ran: string[] | null }[] = [];
  let started: string | null = null;
  for (const e of store.read({ types: [EV.memoryDreamed] })) {
    const d = e.data as Dreamed;
    if (d.status === "started") started = e.ts;
    // From when it started (Task 4 review, M4): what happened while it ran is still news.
    else if (d.status === "done") out.push({ at: started ?? e.ts, end: e.ts, ran: d.ran ?? null });
  }
  return out;
}

/** A memory file in the scope was changed since `since` by anyone but the dream, or by you in the day before it. */
function written(store: EventStore, scope: string, since: string): boolean {
  // The dream may not touch a file you changed in the last day: a change of yours that young at the last dream
  // still waits for it.
  const yours = new Date(new Date(since).getTime() - DAY_MS).toISOString();
  return store.read({ since: yours, types: [EV.memoryWritten, EV.memoryForgotten] }).some((e) => {
    const { path, by } = e.data as { path: string; by: MemoryBy };
    if (!path.startsWith(folderOf(scope)) || byDream(by)) return false;
    return by === "you" || e.ts > since;
  });
}

/** A file in the scope changed on disk since `since` (an edit by hand the index hasn't caught yet). */
function touched(memory: MemoryFiles, scope: string, since: string): boolean {
  const after = new Date(since).getTime();
  return memory.paths().some((p) => {
    if (!p.startsWith(folderOf(scope))) return false;
    try {
      return statSync(join(memory.root, p)).mtimeMs > after;
    } catch {
      return true;
    }
  });
}

/** A file in the scope names a day that has come since the last dream ("until 2026-11-30"). */
function datePassed(memory: MemoryFiles, scope: string, since: string, now: Date): boolean {
  const [from, today] = [dayOf(new Date(since)), dayOf(now)];
  return memory.paths().some((p) => {
    if (!p.startsWith(folderOf(scope))) return false;
    const r = memory.read(p);
    const days = r.ok ? [...r.file.text.matchAll(ISO_DAY)].map((m) => m[1]!) : [];
    return days.some((d) => d > from && d <= today);
  });
}

/** A chat in the project (one the dream may read) had a message or a run since `since`. */
function chatted(db: Db, scope: string, since: string): boolean {
  if (scope === "you") return false;
  return chatsView
    .list(db)
    .some(
      (c) => c.projectId === scope && !c.archived && !c.notRemembered && (c.lastActivityAt ?? "") > since,
    );
}

/**
 * The scopes with something new since the last dream that ran them and ended well (from when it started): a memory
 * file written or forgotten (not by the dream), a file changed on disk, a chat in it, a day named in it that came, or
 * a week since. A scope no dream ran yet always runs.
 */
export function newsIn(d: Deps, scopes: string[], now: Date): Set<string> {
  const done = doneDreams(d.store);
  const weekAgo = new Date(now.getTime() - WEEK_MS).toISOString();
  const news = (s: string) => {
    // The last dream that ran this scope (Task 4 review, I1: not one that planned it and never reached it).
    const last = done.findLast((x) => x.ran === null || x.ran.includes(s));
    const since = last?.at;
    if (!last || !since || since <= weekAgo) return true;
    return (
      written(d.store, s, since) ||
      // Files on disk from when it ended: the dream's own writes change them too (a hand edit meanwhile is an event).
      touched(d.memory, s, last.end) ||
      chatted(d.db, s, since) ||
      datePassed(d.memory, s, since, now)
    );
  };
  return new Set(scopes.filter(news));
}
