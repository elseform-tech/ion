import {
  EV,
  type NewEvent,
  stripControl,
  SUBAGENT_FINDINGS_MAX,
  SUBAGENT_REASON_MAX,
  SUBAGENT_TASK_MAX,
  SUBAGENT_TRANSCRIPT_MAX,
  type SubagentUpdate,
} from "@ion/schema";

type Activity = Extract<SubagentUpdate, { phase: "activity" }>["activity"];
type ToolEntry = Omit<Extract<SubagentUpdate, { phase: "tool" }>, "id">;
type Report = Omit<Extract<SubagentUpdate, { phase: "finished" }>, "id" | "phase">;

export type Heard = {
  last: string;
  failed: string;
  cost: number;
  stopped?: string;
  status?: string;
};

const clean = (text: string, limit: number) => stripControl(text).slice(0, limit);
const field = (value: unknown, limit: number) =>
  typeof value === "string" ? clean(value, limit).trim() || undefined : undefined;

export class SubagentReport {
  private readonly tools = new Set<string>();
  private transcript = 0;
  private replyChars = 0;
  private capped = false;
  private lastActivity?: Activity;

  constructor(
    private readonly append: (e: NewEvent) => unknown,
    private readonly ids: { id: string; chatId: string; runId: string },
  ) {}

  started(name: string, task: string, harness: string, model: string | null): void {
    const requestedModel = model ? clean(model, 200).trim() : "";
    this.update({
      id: this.ids.id,
      phase: "started",
      name,
      task: clean(task, SUBAGENT_TASK_MAX) || " ",
      harness,
      ...(requestedModel ? { requestedModel } : {}),
    });
  }

  model(model: unknown): void {
    if (typeof model !== "string") return;
    const label = clean(model, 200).trim();
    if (label && label.toLowerCase() !== "default")
      this.update({ id: this.ids.id, phase: "model", model: label });
  }

  activity(activity: Activity): void {
    if (activity === this.lastActivity) return;
    this.lastActivity = activity;
    this.update({ id: this.ids.id, phase: "activity", activity });
  }

  tool(data: { name: unknown; toolId: unknown; kind: unknown; summary: unknown }): void {
    const name = field(data.name, 120);
    const toolId = field(data.toolId, 512);
    if (!name || (toolId && this.tools.has(toolId))) return;
    const toolKind = field(data.kind, 20);
    const summary = field(data.summary, 512);
    const kept = this.entry({ phase: "tool", name, toolId, toolKind, summary });
    if (kept && toolId) this.tools.add(toolId);
    this.activity("working");
  }

  toolFinished(data: { toolId: unknown; ok: unknown; summary: unknown }): void {
    const toolId = field(data.toolId, 512);
    if (!toolId || typeof data.ok !== "boolean" || !this.tools.delete(toolId)) return;
    this.update({
      id: this.ids.id,
      phase: "toolFinished",
      toolId,
      ok: data.ok,
      summary: field(data.summary, 512),
    });
  }

  reply(text: string): void {
    const message = clean(text, SUBAGENT_FINDINGS_MAX);
    if (message) this.entry({ phase: "reply", text: message });
  }

  /** Keep replay bounded even when a provider sends many long intermediate replies. */
  private entry(entry: ToolEntry | { phase: "reply"; text: string }): boolean {
    const chars = entry.phase === "reply" ? entry.text.length : 0;
    if (this.transcript >= SUBAGENT_TRANSCRIPT_MAX || this.replyChars + chars > 2 * SUBAGENT_FINDINGS_MAX) {
      if (!this.capped) this.update({ id: this.ids.id, phase: "transcriptCapped" });
      this.capped = true;
      return false;
    }
    this.transcript++;
    this.replyChars += chars;
    this.update({ id: this.ids.id, ...entry });
    return true;
  }

  heard(heard: Heard, response: string | null): void {
    const findings = clean(heard.last, SUBAGENT_FINDINGS_MAX);
    const responseId = response ? /^<ion-data id="([0-9a-f]{16})"/.exec(response)?.[1] : undefined;
    this.finished({
      ...outcome(heard),
      ...(findings ? { findings } : {}),
      ...(responseId ? { responseId } : {}),
    });
  }

  finished({ reason: detail, ...report }: Report): void {
    const reason = detail ? clean(detail, SUBAGENT_REASON_MAX) : undefined;
    this.update({ ...report, id: this.ids.id, phase: "finished", ...(reason ? { reason } : {}) });
  }

  private update(data: SubagentUpdate): void {
    const { chatId, runId } = this.ids;
    this.append({ type: EV.subagentUpdated, origin: "daemon", chatId, runId, data });
  }
}

function outcome(heard: Heard): Report {
  if (heard.stopped) return { status: "failed", reason: `Stopped at ${heard.stopped}.` };
  if (heard.status === "interrupted") return { status: "interrupted", reason: "The subagent was stopped." };
  if (heard.failed || heard.status === "failed")
    return { status: "failed", reason: heard.failed || "The subagent failed." };
  if (heard.status === "capped") return { status: "failed", reason: "The subagent reached its limit." };
  return heard.last ? { status: "done" } : { status: "failed", reason: "The subagent returned no findings." };
}
