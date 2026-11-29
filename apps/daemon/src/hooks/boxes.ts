import type { HookEntry } from "@ion/config";
import type { RunSandbox } from "@ion/adapter-kit";
import type { HookPart } from "./compat.js";
import { worktreeSandbox } from "./folder.js";
import {
  callOfPayload,
  type HookPlan,
  hookPlan,
  type OutsideGate,
  ownThing,
  partKey,
  partThing,
} from "./outside.js";

type PlanOpts = Parameters<typeof hookPlan>[0];
type At = Parameters<typeof hookPlan>[2];

/**
 * A plugin part's own sandbox: written as the agent does in a Full run (or, on Linux, let out); its tag and what's
 * allowed it, and what's blocked while it runs heard and decided until it's done (macOS; the user, 2026-11-29).
 */
export function partBox(
  sb: RunSandbox,
  worktree: string | null,
  part: HookPart,
  o: { out: Set<string>; plans: Map<string, HookPlan> },
) {
  const key = partKey(part);
  const plan = o.plans.get(key);
  const box = worktreeSandbox(sb, worktree, !!plan?.full || o.out.has(key), plan?.extra);
  const watch = plan?.start?.();
  if (!watch) return box;
  return {
    ...box,
    done: (lingering?: boolean) => {
      box.done(lingering);
      void watch.end();
    },
  };
}

/** Each part's sandbox plan for this run (by key). */
export async function plansFor(o: PlanOpts, parts: HookPart[], at: At): Promise<Map<string, HookPlan>> {
  const all = await Promise.all(
    parts.map(async (p) => [partKey(p), await hookPlan(o, partThing(p, at.projectId), at)] as const),
  );
  return new Map(all);
}

/** Linux: the parts you let out of the sandbox now in this chat's project (by part). */
export async function letOut(
  gate: OutsideGate | undefined,
  parts: HookPart[],
  run: { chatId: string; projectId: string | null },
): Promise<Set<string>> {
  if (!gate) return new Set();
  const keys = await Promise.all(
    parts.map(async (p) =>
      (await gate.allowed(partThing(p, run.projectId), run.chatId)) ? partKey(p) : null,
    ),
  );
  return new Set(keys.filter((k): k is string => k !== null));
}

/**
 * Your hook's sandbox for this run: written as the agent does in a Full run (or, on Linux, let out); its tag and what's
 * allowed it, and what's blocked while it runs heard and decided (macOS; the user, 2026-11-29).
 */
export async function ownBox(
  o: PlanOpts & { sandbox?: RunSandbox; outside?: OutsideGate },
  h: HookEntry,
  w: {
    chatId: string | null;
    projectId: string | null;
    folder: { worktree?: string; unchecked?: true };
    payload: object;
    runId: unknown;
  },
) {
  const thing = ownThing(h, w.projectId);
  const call = callOfPayload(w.payload);
  const plan = await hookPlan(o, thing, {
    ...{ chatId: w.chatId, projectId: w.projectId },
    ...(typeof w.runId === "string" ? { runId: w.runId } : {}),
    ...(call ? { call } : {}),
    ...(w.folder.worktree ? { cwd: w.folder.worktree } : {}),
  });
  const letOutHere = async () => !!w.chatId && !!o.outside && (await o.outside.allowed(thing, w.chatId));
  const out = !!w.folder.worktree && (plan.full || (!plan.start && (await letOutHere())));
  const box =
    o.sandbox && (w.folder.worktree || w.folder.unchecked)
      ? worktreeSandbox(o.sandbox, w.folder.worktree ?? null, out, plan.extra)
      : null;
  return { thing, out, box, watch: box ? plan.start?.() : undefined };
}
