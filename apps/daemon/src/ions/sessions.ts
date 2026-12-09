import { mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { type HarnessAdapter, ResumeFailed, type Session, type StartOpts } from "@ion/adapter-kit";
import { EV } from "@ion/schema";
import { DREAM_ION } from "../memory/dream-rules.js";
import type { Db, EventStore } from "../store/index.js";
import { ionsView } from "../views/ions.js";

/** An ion's session as kept between its turns: its agent, its native id, and the projects its tools saw. */
export type Kept = { harness: string; nativeId: string; projects: string[] };
type Deps = { db: Db; store: EventStore };

type SessionRecord = { projects?: string[] };

function recordedSession(d: Deps, ionId: string): SessionRecord | undefined {
  return d.store.read({ chatId: `ion:${ionId}`, types: [EV.ionSession], limit: 1, newest: true })[0]?.data as
    | SessionRecord
    | undefined;
}

export const recordedScope = (d: Deps, ionId: string) => recordedSession(d, ionId)?.projects?.join("\n");

/** Record a scope before any provider sees its contents, even if the attempt never saves a session. */
function keepScope(d: Deps, ionId: string, projects: string[]): void {
  const prior = recordedSession(d, ionId);
  if (prior?.projects?.join("\n") === projects.join("\n")) return;
  const chatId = `ion:${ionId}`;
  const hasHistory = !!prior || d.store.read({ chatId, types: [EV.ionSaid], limit: 1 }).length > 0;
  d.store.append({
    chatId,
    runId: null,
    origin: "daemon",
    type: EV.ionSession,
    data: { ionId, harness: null, nativeId: null, projects, ...(hasHistory ? { scopeChanged: true } : {}) },
  });
}

/**
 * The native session to resume, or null when the same scope switched agents and needs a summary. No matching
 * scope returns undefined: a project kept from ion chief or removed is forgotten with the session that knew it.
 */
export function resumeOf(
  d: Deps,
  ionId: string,
  harness: string,
  projects: string[],
): string | null | undefined {
  // Each dream starts afresh, and keeps no session.
  if (ionId === DREAM_ION) return undefined;
  keepScope(d, ionId, projects);
  const s = ionsView.session(d.db, ionId);
  const same = s?.projects?.join("\n") === projects.join("\n");
  if (!s || !same) return undefined;
  return s.harness === harness ? s.nativeId : null;
}

/**
 * A session the agent can't resume (gone, expired) is started anew. `before`: what the resumed session had cost so
 * far (an agent reporting running totals reports the turn's own as the difference).
 */
export async function startSession(
  adapter: HarnessAdapter,
  opts: StartOpts,
  resume: string | undefined,
  before?: number,
): Promise<{ session: Session; resumed: boolean }> {
  if (!resume) return { session: await adapter.start(opts), resumed: false };
  try {
    const cost = before === undefined ? {} : { costBefore: before };
    return { session: await adapter.start({ ...opts, resume, ...cost }), resumed: true };
  } catch (e) {
    if (e instanceof ResumeFailed) return { session: await adapter.start(opts), resumed: false };
    throw e;
  }
}

/** Forgets the ion's session (when it has one), so its next turn starts a fresh one. */
export function forgetSession(d: Deps, ionId: string): void {
  const s = ionsView.session(d.db, ionId);
  if (!s) return;
  d.store.append({
    chatId: `ion:${ionId}`,
    runId: null,
    origin: "daemon",
    type: EV.ionSession,
    data: { ionId, harness: null, nativeId: null, ...(s.projects ? { projects: s.projects } : {}) },
  });
}

/** Records the ion's session when it's new (another agent, a session it couldn't resume, other projects). */
export function keepSession(d: Deps, ionId: string, k: Kept): void {
  if (ionId === DREAM_ION) return;
  const s = ionsView.session(d.db, ionId);
  const same = s?.projects?.join("\n") === k.projects.join("\n");
  if (s?.harness === k.harness && s.nativeId === k.nativeId && same) return;
  d.store.append({
    chatId: `ion:${ionId}`,
    runId: null,
    origin: "daemon",
    type: EV.ionSession,
    data: { ionId, ...k },
  });
}

const PLAIN = /^[A-Za-z0-9._-]+$/;

/**
 * A daemon-only folder made for one turn's agent's own files in ion's own turns (Grok's home of its own, Dream's
 * profile), under `ions/_own/<ion>/<turn>` (Plan 22 Task 4; security scan, 2026-11-28: never shared, never reused).
 * Each id must be a plain name.
 */
export function ownFolder(dataDir: string, ionId: string, turnId: string): string {
  const base = resolve(dataDir, "ions", "_own");
  for (const id of [ionId, turnId])
    if (!PLAIN.test(id) || id === "." || id === "..")
      throw new Error(`Not a plain name: ${JSON.stringify(id)}`);
  const dir = resolve(base, ionId, turnId);
  if (!dir.startsWith(base + sep)) throw new Error("Not a folder of ion's");
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  mkdirSync(dir, { mode: 0o700 });
  return dir;
}

/** What ion's own turn starts with in its folder: lean, and (Dream) its web off with its profile there. */
export const ownStart = (dir: string, dream: boolean) => ({
  lean: dir,
  ionTurn: true as const,
  ...(dream ? { noWeb: true, bareHome: dir } : {}),
});

/** Removes a turn's folder. */
function dropOwnFolder(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * A turn's folder once its session is over (Task 4 review, M2/M3): it goes when its session closed, or when its start
 * failed; while a session may still be open (it didn't close) it's left alone; while the agent is still starting, it
 * goes once that start settled and what it started closed.
 */
export function settleOwnFolder(
  dir: string,
  o: { closed: boolean | null; started: Promise<unknown>; close: () => Promise<boolean> },
): void {
  if (o.closed === false) return;
  if (o.closed) return dropOwnFolder(dir);
  void o.started.then(o.close, () => true).then((gone) => gone && dropOwnFolder(dir));
}

/** Clears every turn's folder (the daemon's start: no turn is live; a stuck session's or a crash's go too). */
export function clearOwnFolders(dataDir: string): void {
  rmSync(join(dataDir, "ions", "_own"), { recursive: true, force: true });
}
