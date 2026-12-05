import type { AdapterEvent } from "@ion/adapter-kit";
import {
  EV,
  stripControl,
  SUBAGENT_FINDINGS_MAX,
  SUBAGENT_REASON_MAX,
  SUBAGENT_TASK_MAX,
  type SubagentUpdate,
} from "@ion/schema";

type Json = Record<string, unknown>;
type Start = Extract<SubagentUpdate, { phase: "started" }>;
type Active = { id: string; run: string; tool: string | null; complete: boolean };

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? stripControl(value).trim().slice(0, max) : "";
const key = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= 512 ? v : null;
const event = (data: SubagentUpdate): AdapterEvent => ({ type: EV.subagentUpdated, data });

/** Older SDKs omit task_type but only Agent tool notifications name a subagent_type. */
function isAgentTask(u: Json): boolean {
  return u.task_type === "local_agent" || (u.task_type === undefined && Boolean(text(u.subagent_type, 160)));
}

/** Claude SDK task ids survive a resume. The run id identifies one execution of that task. */
export class ClaudeNativeSubagents {
  private readonly byTask = new Map<string, Active>();

  update(u: Json): AdapterEvent[] {
    if (u.subtype !== "task_started" && u.subtype !== "task_notification") return [];
    const task = key(u.task_id);
    const session = key(u.session_id);
    if (!task || !session) return [];
    const id = JSON.stringify([session, task]);
    const run = key(u.run_id) ?? "";
    const tool = key(u.tool_use_id);
    const before = this.byTask.get(id);
    return u.subtype === "task_started"
      ? this.start(u, { id, run, tool }, before)
      : this.finish(u, { id, run, tool }, before);
  }

  private start(u: Json, ids: Omit<Active, "complete">, before?: Active): AdapterEvent[] {
    if (u.ambient === true || u.skip_transcript === true || !isAgentTask(u)) return [];
    if (before && ids.run <= before.run) return [];
    const name = text(u.subagent_type ?? u.description, 160);
    const task = text(u.prompt ?? u.description, SUBAGENT_TASK_MAX);
    if (!name || !task) return [];
    const id = `native:claude-code:${ids.id}:${JSON.stringify(ids.run || ids.tool || "legacy")}`;
    this.byTask.set(ids.id, { ...ids, id, complete: false });
    const data: Start = {
      id,
      phase: "started",
      name,
      task,
      harness: "claude-code",
      ...(ids.tool ? { toolId: ids.tool } : {}),
    };
    return [event(data)];
  }

  private finish(u: Json, ids: Omit<Active, "complete">, before?: Active): AdapterEvent[] {
    if (!before || before.complete || ids.run !== before.run) return [];
    if (ids.tool && before.tool && ids.tool !== before.tool) return [];
    const id = before.id;
    const status = { completed: "done", failed: "failed", stopped: "interrupted" } as const;
    const value =
      typeof u.status === "string" && Object.hasOwn(status, u.status)
        ? status[u.status as keyof typeof status]
        : undefined;
    if (!value) return [];
    before.complete = true;
    const summary = text(u.summary, value === "done" ? SUBAGENT_FINDINGS_MAX : SUBAGENT_REASON_MAX);
    const body = value === "done" ? { findings: summary } : { reason: summary };
    return [event({ id, phase: "finished", status: value, ...(summary ? body : {}) })];
  }
}
