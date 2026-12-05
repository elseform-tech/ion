import { SUBAGENT_TRANSCRIPT_MAX, type SubagentUpdate } from "@ion/schema";

type Start = Extract<SubagentUpdate, { phase: "started" }>;
type TranscriptEntry = Extract<SubagentUpdate, { phase: "tool" | "reply" }>;
type Finish = Extract<SubagentUpdate, { phase: "finished" }>;

export type SubagentRun = Omit<Start, "phase"> &
  Omit<Finish, "id" | "phase" | "status"> & {
    runId: string | null;
    started: string;
    model?: string;
    activity?: "thinking" | "working";
    avatar: number;
    transcript?: readonly TranscriptEntry[];
    transcriptCapped?: boolean;
    status: "running" | Finish["status"];
    ended?: string;
  };

export function subagentRun(
  before: SubagentRun | undefined,
  update: SubagentUpdate,
  at: { runId: string | null; ts: string },
  avatar: number,
): SubagentRun | undefined {
  if (update.phase === "started") {
    return (
      before ?? {
        id: update.id,
        name: update.name,
        task: update.task,
        harness: update.harness,
        requestedModel: update.requestedModel,
        runId: at.runId,
        started: at.ts,
        avatar,
        status: "running",
      }
    );
  }
  if (!before || before.runId !== at.runId || before.status !== "running") return before;
  switch (update.phase) {
    case "model":
      return { ...before, model: update.model };
    case "activity":
      return { ...before, activity: update.activity };
    case "tool":
    case "reply": {
      const transcript = before.transcript ?? [];
      return transcript.length < SUBAGENT_TRANSCRIPT_MAX
        ? { ...before, transcript: [...transcript, update] }
        : before;
    }
    case "transcriptCapped":
      return { ...before, transcriptCapped: true };
    case "finished": {
      const { status, reason, findings, responseId } = update;
      return { ...before, status, reason, findings, responseId, ended: at.ts };
    }
  }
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
