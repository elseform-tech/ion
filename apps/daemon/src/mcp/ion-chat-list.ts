import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ChatInfo } from "@ion/schema";
import { z } from "zod";
import { agentLabel } from "../adapters/registry.js";
import { wrapData } from "../context/index.js";
import type { Db } from "../store/index.js";
import { needsView } from "../views/needs.js";
import { type RunRow, runsView } from "../views/runs.js";
import { cleanWhy } from "../ions/fallback.js";
import { guard, ok, q } from "./result.js";
import { historyLines } from "./tools.js";
import { whenOf } from "./when.js";

/**
 * An ion's view of a project's chats in one call (Plan 26 Task 3, 2026-11-30): each chat's title, state, agent and
 * model, when it started and was last active, its runs and how they ended, the last failure's reason, and its cost.
 * The PM evals took 25–60 calls of search_chats and chat_history for "who's on what", "what's stuck" and "what
 * happened yesterday", and still had no agent, date or error to give.
 */

/** The most chats one call lists, newest first. */
const LIST_MAX = 30;

/** A run's end in plain words. */
const ENDED: Record<string, string> = {
  done: "done",
  failed: "failed",
  interrupted: "stopped",
  running: "running",
  queued: "waiting to start",
};

/** The chat's state now, in the words ions say: waiting on you comes first. */
function stateOf(c: ChatInfo, asking: boolean): string {
  if (asking) return "waiting on you (a question)";
  if (c.waiting) return `waiting (${c.waiting})`;
  return c.lastRunStatus ? (ENDED[c.lastRunStatus] ?? c.lastRunStatus) : "no runs";
}

/** Its runs, in order: "2 runs: failed, then done". */
const runsLine = (runs: RunRow[]) =>
  `${runs.length} run${runs.length === 1 ? "" : "s"}: ${runs.map((r) => ENDED[r.status] ?? r.status).join(", then ")}`;

/** Its agent and model ("on Grok Build, model x"), when it ran. */
function agentPart(last: RunRow | undefined): string[] {
  if (!last?.harness) return [];
  const model = last.model ? ", model " + last.model : "";
  return [`agent: ${agentLabel(last.harness)}${model}`];
}

/** When it started and was last active. */
function datesPart(c: ChatInfo, runs: RunRow[], now: Date): string[] {
  const first = runs[0]?.startedAt;
  return [
    ...(first ? [`started ${whenOf(first, now)}`] : []),
    ...(c.lastActivityAt ? [`last ${whenOf(c.lastActivityAt, now)}`] : []),
  ];
}

/** Its runs, its cost, and why its last run failed (an agent's words: quoted). */
function runsPart(runs: RunRow[]): string[] {
  const last = runs.at(-1);
  const cost = runs.reduce((n, r) => n + (r.cost ?? 0), 0);
  const error = last?.status === "failed" ? last.error : null;
  return [
    ...(runs.length ? [runsLine(runs)] : []),
    ...(cost > 0 ? [`$${cost.toFixed(2)}`] : []),
    ...(error ? [`error ${q(cleanWhy(error))}`] : []),
  ];
}

/** One chat on one line (its title is your words or an ion's: quoted). */
function chatLine(c: ChatInfo, runs: RunRow[], o: { asking: boolean; now: Date }): string {
  const parts = [
    `${q(c.title)} [${c.chatId}]`,
    stateOf(c, o.asking),
    ...agentPart(runs.at(-1)),
    ...datesPart(c, runs, o.now),
    ...(c.by === "ion" ? ["started by ion"] : []),
    ...runsPart(runs),
  ];
  return `- ${parts.join(" · ")}`;
}

type ListDeps = {
  db: Db;
  /** The projects a lookup covers (the one asked for, if allowed; else all the ion's). */
  ids: (projectId?: string) => string[];
  /** The chats an ion may read (never one you said not to remember). */
  chats: () => ChatInfo[];
  now?: () => Date;
};

type ListOptions = { projectId?: string; days?: number; runningOnly?: boolean; offset?: number };

/** The chats of some projects, each project's newest first, as data. */
export function chatList(d: ListDeps, o: ListOptions): string {
  const now = d.now?.() ?? new Date();
  const ids = d.ids(o.projectId);
  // days 1: today; 2: since yesterday's start (local days, as the user means them).
  const since = o.days
    ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - o.days + 1).getTime()
    : 0;
  const runs = runsView.rows(d.db).sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""));
  const asking = new Set(needsView.open(d.db).map((n) => n.chatId));
  const chats = d.chats();
  const offset = o.offset ?? 0;
  const blocks = ids.map((p) => {
    const mine = chats
      .filter((c) => c.projectId === p && !c.archived && Date.parse(c.lastActivityAt ?? "") >= since)
      .filter((c) => !o.runningOnly || (c.lastRunStatus === "running" && !c.waiting && !asking.has(c.chatId)))
      .sort((a, b) => (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? ""));
    const lines = mine.slice(offset, offset + LIST_MAX).map((c) =>
      chatLine(
        c,
        runs.filter((r) => r.chatId === c.chatId),
        { asking: asking.has(c.chatId), now },
      ),
    );
    const more = mine.length > offset + LIST_MAX ? `\nMore chats with offset ${offset + LIST_MAX}.` : "";
    return `${p}:\n${lines.join("\n") || "- no chats"}${more}`;
  });
  return wrapData("chats", [`Now ${whenOf(now.toISOString(), now)}.`, ...blocks].join("\n"));
}

export function registerChatList(server: McpServer, d: ListDeps): void {
  server.registerTool(
    "chat_list",
    {
      description:
        "Chats in a project (or all yours), newest first: state, agent and model, dates, run outcomes, last error, and cost. Use these outcomes directly for status and progress. Do not fetch each history. Use runningOnly without days for who's working now. Use the same filters and the returned offset for more.",
      inputSchema: {
        projectId: z.string().optional(),
        runningOnly: z.boolean().optional(),
        offset: z.number().int().min(0).max(1_000_000).optional(),
        days: z
          .number()
          .int()
          .min(1)
          .max(90)
          .optional()
          .describe("Only chats active in the last this many days (1: today)"),
      },
    },
    guard((o: ListOptions) => ok(chatList(d, o))),
  );
}

/**
 * A chat's messages and then its runs, for an ion (Plan 26 Task 3b): each run's agent, when it started, how it ended
 * and, for a failure, its error. A failed run's reason was never in chat_history ("the chat records no reason").
 */
export function ionHistory(db: Db, chatId: string, o: { limit: number; now?: Date }): string {
  const now = o.now ?? new Date();
  const runs = runsView
    .rows(db)
    .filter((r) => r.chatId === chatId)
    .sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""));
  const lastFailed = runs.at(-1)?.status === "failed" ? runs.at(-1) : undefined;
  const runLines = runs.map((r, i) => {
    const when = r.startedAt ? ` ${whenOf(r.startedAt, now)}` : "";
    const on = r.harness ? ` on ${agentLabel(r.harness)}` : "";
    // Only the last run's failure says why, cleaned (commit security review, 2026-11-30: ions' context and the
    // memory they write never collect an agent's raw error text).
    const why = r === lastFailed && r.error ? `: ${q(cleanWhy(r.error))}` : "";
    return `run ${i + 1}${on},${when}: ${ENDED[r.status] ?? r.status}${why}`;
  });
  return wrapData(`chat ${chatId}`, [...historyLines(db, chatId, o.limit), ...runLines].join("\n"));
}
