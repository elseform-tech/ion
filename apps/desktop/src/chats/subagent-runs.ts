import type { SubagentUpdate } from "@ion/schema";

type Start = Extract<SubagentUpdate, { phase: "started" }>;
type Finish = Extract<SubagentUpdate, { phase: "finished" }>;

export type SubagentRun = Omit<Start, "phase"> &
  Omit<Finish, "id" | "phase" | "status"> & {
    runId: string | null;
    native?: true;
    started: string;
    model?: string;
    status: "running" | Finish["status"];
    ended?: string;
  };

type EventStamp = { runId: string | null; ts: string; origin: "daemon" | "adapter" };

function startRun(update: Start, at: EventStamp): SubagentRun {
  return {
    id: update.id,
    name: update.name,
    task: update.task,
    harness: update.harness,
    ...(update.toolId ? { toolId: update.toolId } : {}),
    ...(at.origin === "adapter" ? { native: true as const } : {}),
    runId: at.runId,
    started: at.ts,
    status: "running",
  };
}

export function subagentRun(
  before: SubagentRun | undefined,
  update: SubagentUpdate,
  at: EventStamp,
): SubagentRun | undefined {
  if (update.phase === "started") return before ?? startRun(update, at);
  if (!before || before.runId !== at.runId) return before;
  if (update.phase === "model") return { ...before, model: update.model };
  return {
    ...before,
    status: update.status,
    ended: at.ts,
    ...(update.reason ? { reason: update.reason } : {}),
    ...(update.findings ? { findings: update.findings } : {}),
    ...(update.responseId ? { responseId: update.responseId } : {}),
  };
}

/** A parent can end without a subagent result if ion was restarted while the child was running. */
export function interruptSubagents(
  subagents: Record<string, SubagentRun>,
  at: { runId: string | null; ts: string },
  nativeOnly = false,
): Record<string, SubagentRun> {
  const running = Object.values(subagents).filter(
    (s) => s.status === "running" && s.runId === at.runId && (!nativeOnly || s.native),
  );
  if (!running.length) return subagents;
  const next = { ...subagents };
  for (const run of running) {
    const ended = { ...run, ended: at.ts };
    next[run.id] = run.native
      ? { ...ended, status: "unknown", reason: "The agent did not report how this subagent ended." }
      : { ...ended, status: "interrupted", reason: "The chat's run ended." };
  }
  return next;
}

/** Keep a native tool's output visible if its workspace row cannot show the outcome. */
export function hasNativeOutcome(w: SubagentRun): boolean {
  if (!w.native) return false;
  if (w.status === "done") return Boolean(w.findings?.trim());
  return (w.status === "failed" || w.status === "interrupted") && Boolean(w.reason?.trim());
}

/** ACP's bare name can also belong to a plugin. Fold a step only when its output carries ion's receipt for this run. */
export function hasSubagentResponse(
  name: string,
  output: string,
  runId: string,
  subagents: Record<string, SubagentRun>,
): boolean {
  if (!["mcp__ion__subagent", "ion__subagent", "ion_subagent"].includes(name)) return false;
  const responseId = /<ion-data id="([0-9a-f]{16})" source="subagent /.exec(output)?.[1];
  return Boolean(
    responseId && Object.values(subagents).some((s) => s.runId === runId && s.responseId === responseId),
  );
}
