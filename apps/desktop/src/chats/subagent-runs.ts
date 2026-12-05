import { SUBAGENT_TRANSCRIPT_MAX, type SubagentUpdate } from "@ion/schema";
import type { Step, Work } from "./steps.js";

type Start = Extract<SubagentUpdate, { phase: "started" }>;
type ToolEnd = Extract<SubagentUpdate, { phase: "toolFinished" }>;
type Activity = Extract<SubagentUpdate, { phase: "activity" }>["activity"];
type TranscriptEntry =
  | (Extract<SubagentUpdate, { phase: "tool" }> & { ok?: boolean })
  | Extract<SubagentUpdate, { phase: "reply" }>
  | { phase: "thought"; from: string; to?: string };
type Finish = Extract<SubagentUpdate, { phase: "finished" }>;

export type SubagentRun = Omit<Start, "phase"> &
  Omit<Finish, "id" | "phase" | "status"> & {
    runId: string | null;
    started: string;
    model?: string;
    activity?: Activity;
    avatar: number;
    transcript?: readonly TranscriptEntry[];
    transcriptCapped?: boolean;
    status: "running" | Finish["status"];
    ended?: string;
  };

function closeThought(transcript: readonly TranscriptEntry[], at: string): readonly TranscriptEntry[] {
  const last = transcript.at(-1);
  return last?.phase === "thought" && !last.to
    ? [...transcript.slice(0, -1), { ...last, to: at }]
    : transcript;
}

function activityChanged(run: SubagentRun, activity: Activity, at: string): SubagentRun {
  if (activity === run.activity) return run;
  const transcript = closeThought(run.transcript ?? [], at);
  return {
    ...run,
    activity,
    transcript:
      activity === "thinking" && transcript.length < SUBAGENT_TRANSCRIPT_MAX
        ? [...transcript, { phase: "thought", from: at }]
        : transcript,
  };
}

function workStep(entry: TranscriptEntry, ended: string | undefined): Step[] {
  if (entry.phase === "tool") {
    const { name, summary = "", toolKind = "other", ok } = entry;
    return [{ kind: "tool", name, summary, toolKind, ...(ok === undefined ? {} : { ok }) }];
  }
  if (entry.phase !== "thought") return [];
  const to = entry.to ?? ended;
  return [
    {
      kind: "think",
      text: "",
      from: entry.from,
      to: to ?? entry.from,
      ...(to ? {} : { pending: true as const }),
    },
  ];
}

export function subagentWork(w: SubagentRun): Work {
  return {
    kind: "work",
    runId: w.id,
    started: w.started,
    ...(w.ended ? { ended: w.ended } : {}),
    steps: (w.transcript ?? []).flatMap((entry) => workStep(entry, w.ended)),
  };
}

function finishTool(run: SubagentRun, update: ToolEnd): SubagentRun {
  const transcript = run.transcript?.map((entry) =>
    entry.phase === "tool" && entry.toolId === update.toolId
      ? { ...entry, ok: update.ok, summary: update.summary ?? entry.summary }
      : entry,
  );
  return transcript ? { ...run, transcript } : run;
}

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
      return activityChanged(before, update.activity, at.ts);
    case "tool":
    case "reply": {
      const transcript = closeThought(before.transcript ?? [], at.ts);
      return transcript.length < 2 * SUBAGENT_TRANSCRIPT_MAX
        ? { ...before, transcript: [...transcript, update] }
        : before;
    }
    case "toolFinished":
      return finishTool(before, update);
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
