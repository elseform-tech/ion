import { EV, type EffortLevel } from "@ion/schema";
import type { EventStore } from "../store/index.js";

/* What a chat's next run (or an ion's next turn) keeps from its last: its brain and access, and its session's cost so far. */

type Brain = { harness?: string; model?: string; effort?: EffortLevel; access?: "auto" | "full" };

/**
 * A follow-up keeps the chat's last brain (Plan 24 live check, 2026-11-29): the access, model and effort of its last
 * run, unless the message names its own. The model and effort only on the same agent (another agent's model means
 * nothing to it).
 */
export function withKept<A extends Brain>(
  store: EventStore,
  chatId: string | null,
  harness: string,
  args: A,
): A {
  if (!chatId) return args;
  const last = store.read({ chatId, types: [EV.runQueued], newest: true, limit: 1 })[0]?.data as
    | Brain
    | undefined;
  if (!last) return args;
  const same = last.harness === harness;
  const access = args.access ?? last.access;
  const model = args.model || (same ? last.model : undefined);
  const effort = args.effort || (same ? last.effort : undefined);
  return {
    ...args,
    ...(access ? { access } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
  };
}

/** How far back a chat's events are read for its session's last cost. */
const LOOK_BACK = 500;

/**
 * What a chat's (or an ion's) session had cost so far, as its agent last reported it: an agent that reports the
 * session's running cost (opencode) reports a resumed run's own as the difference (Plan 24 live check, 2026-11-29).
 * A run from before ion kept `sessionCostUsd` reported the total as its cost. Undefined when none is known.
 */
export function costBefore(store: EventStore, chatId: string, sessionId: string): number | undefined {
  const events = store.read({
    chatId,
    types: [EV.runStarted, EV.usageReported],
    newest: true,
    limit: LOOK_BACK,
  });
  const sessionOf = new Map<string, unknown>();
  for (const e of events)
    if (e.type === EV.runStarted && e.runId)
      sessionOf.set(e.runId, (e.data as { sessionId?: unknown }).sessionId);
  for (const e of events.toReversed()) {
    if (e.type !== EV.usageReported || !e.runId || sessionOf.get(e.runId) !== sessionId) continue;
    const d = e.data as { costUsd?: unknown; sessionCostUsd?: unknown };
    const total = d.sessionCostUsd ?? d.costUsd;
    if (typeof total === "number") return total;
  }
  return undefined;
}

/** A resumed session's start options: its id, and what it had cost so far when that's known. */
export function resumeOpts(
  store: EventStore,
  chatId: string,
  resume: string,
): { resume: string; costBefore?: number } {
  const before = costBefore(store, chatId, resume);
  return before === undefined ? { resume } : { resume, costBefore: before };
}

/**
 * What one of ion's own sessions (an ion's turns) had cost so far: its last total in the agents' ledger, where its
 * turns' usage is stamped with the session (costBefore is a chat's).
 */
export function ledgerCostBefore(store: EventStore, sessionId: string): number | undefined {
  const used = store.read({ types: [EV.usageReported], newest: true, limit: LOOK_BACK });
  const last = used.findLast((e) => {
    const d = e.data as { sessionId?: unknown; sessionCostUsd?: unknown };
    return d.sessionId === sessionId && typeof d.sessionCostUsd === "number";
  });
  return last ? (last.data as { sessionCostUsd: number }).sessionCostUsd : undefined;
}

/** A turn's running total in the ledger names its session, so the next turn on it reports its own (ledgerCostBefore). */
export function withSession<E extends { type: string; data: unknown }>(
  e: E,
  sessionId: string | null | undefined,
): E {
  const d = e.data as { sessionCostUsd?: unknown };
  if (e.type !== EV.usageReported || d.sessionCostUsd === undefined || !sessionId) return e;
  return { ...e, data: { ...(e.data as object), sessionId } };
}
