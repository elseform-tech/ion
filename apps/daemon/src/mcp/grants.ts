import type { DreamPass } from "../memory/dream-rules.js";
import type { IonMemory } from "../memory/switch.js";
import { createHash, randomBytes } from "node:crypto";

/**
 * What a run's key may see: its own project (and chat, as the default for history). `memory` (the user, 2026-11-23):
 * "none", no memory at all (off in its project, or a chat you said not to remember); "project", its project's files
 * only (your own memory is off); absent, both.
 */
export type RunScope = {
  kind: "run";
  skillAgent?: string;
  projectId: string;
  chatId: string;
  runId: string;
  memory?: "none" | "project";
};

/** What an ion's key may see for one turn: the projects it looks after (ion chief: those shared with it). */
/** An ion's turn; `report`: a turn the daemon asked for (a thread's report), which writes nothing and starts nothing. */
export type IonScope = {
  kind: "ion";
  ionId: string;
  projects: string[];
  routineProject?: string;
  request?: string;
  turnId: string;
  report?: true;
  verificationPeers?: { id: string; name: string }[];
  /** ion's dream's pass: which files it sees and changes, and how many changes it has left. */
  dream?: DreamPass & { max: number };
  /** Some of its memory is off (the user, 2026-11-23): yours, or projects'; absent, all of it is on. */
  memory?: IonMemory;
  /** ion's nightly check of an agent (Plan 21 Task 5): the word its one tool gives back. */
  check?: { word: string };
};

export type Scope = RunScope | IonScope;

/**
 * What a key opens: ion's MCP server, the gate (where a harness's hook reports tool calls), or ion's commands for
 * tools from inside a chat (`ION_RUN_KEY`, the `ion` CLI's way in).
 */
type KeyKind = "mcp" | "gate" | "cli";

/** What a run or a turn may only do a few times: write memory, start threads. */
type Counted = "write" | "thread" | "verification";

export type Grants = {
  /** A fresh key for one run or one ion's turn; it works until its grants are revoked. */
  create(scope: Scope, kind?: KeyKind): string;
  /** Revokes the keys of a run (its runId) or of an ion's turn (its turnId). */
  revoke(id: string): void;
  /** The key's scope, only when it's a live key of this kind. */
  check(key: string, kind?: KeyKind): Scope | null;
  /** Counts one memory write for the run or turn (-1 gives one back); the count goes away with its grants. */
  noteWrite(id: string, by?: 1 | -1): number;
  /** Counts one thread started in the turn (-1 gives a slot back); the count goes away with its grants. */
  noteThread(id: string, by?: 1 | -1): number;
  noteVerification(id: string): number;
  /** Reserve a task until the turn ends. Release it if the start fails so the ion can retry. */
  reserveThreadTask(id: string, task: string): (() => void) | null;
  /** Whether the run or turn wrote memory or started a thread (its counts, while its grants live). */
  used(id: string): boolean;
};

const hash = (key: string) => createHash("sha256").update(key).digest("hex");
const idOf = (s: Scope) => (s.kind === "run" ? s.runId : s.turnId);

/** Keys are kept only as hashes, so looking one up takes the same time whatever its first characters. */
export function createGrants(): Grants {
  const byHash = new Map<string, { scope: Scope; kind: KeyKind }>();
  const counts = new Map<string, number>();
  const threadTasks = new Map<string, Set<string>>();
  const note = (id: string, what: Counted, by = 1) => {
    const n = (counts.get(`${what}:${id}`) ?? 0) + by;
    counts.set(`${what}:${id}`, n);
    return n;
  };
  return {
    create(scope, kind = "mcp") {
      const key = randomBytes(32).toString("hex");
      byHash.set(hash(key), { scope: structuredClone(scope), kind });
      return key;
    },
    revoke(id) {
      for (const [h, s] of byHash) if (idOf(s.scope) === id) byHash.delete(h);
      counts.delete(`write:${id}`);
      counts.delete(`thread:${id}`);
      counts.delete(`verification:${id}`);
      threadTasks.delete(id);
    },
    noteWrite: (id, by = 1) => note(id, "write", by),
    noteThread: (id, by = 1) => note(id, "thread", by),
    noteVerification: (id) => note(id, "verification"),
    reserveThreadTask(id, task) {
      const tasks = threadTasks.get(id) ?? new Set<string>();
      if (tasks.has(task)) return null;
      tasks.add(task);
      threadTasks.set(id, tasks);
      return () => {
        tasks.delete(task);
      };
    },
    used: (id) =>
      (["write", "thread", "verification"] as const).some((kind) => (counts.get(`${kind}:${id}`) ?? 0) > 0),
    check(key, kind = "mcp") {
      const s = byHash.get(hash(key));
      return s && s.kind === kind ? structuredClone(s.scope) : null;
    },
  };
}
