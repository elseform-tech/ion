import type { SubagentUpdate } from "@ion/schema";

type Start = Extract<SubagentUpdate, { phase: "started" }>;
type Finish = Extract<SubagentUpdate, { phase: "finished" }>;

export type SubagentRun = Omit<Start, "phase"> &
  Omit<Finish, "id" | "phase" | "status"> & {
    runId: string | null;
    started: string;
    model?: string;
    status: "running" | Finish["status"];
    ended?: string;
  };

export function subagentRun(
  before: SubagentRun | undefined,
  update: SubagentUpdate,
  at: { runId: string | null; ts: string },
): SubagentRun | undefined {
  if (update.phase === "started") {
    return (
      before ?? {
        id: update.id,
        name: update.name,
        task: update.task,
        harness: update.harness,
        runId: at.runId,
        started: at.ts,
        status: "running",
      }
    );
  }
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
): Record<string, SubagentRun> {
  const running = Object.values(subagents).filter((s) => s.status === "running" && s.runId === at.runId);
  if (!running.length) return subagents;
  const next = { ...subagents };
  for (const run of running)
    next[run.id] = { ...run, status: "interrupted", ended: at.ts, reason: "The chat's run ended." };
  return next;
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
