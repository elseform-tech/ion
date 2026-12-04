import { type AdapterEvent, blocksText } from "@ion/adapter-kit";
import {
  EV,
  stripControl,
  SUBAGENT_FINDINGS_MAX,
  SUBAGENT_REASON_MAX,
  SUBAGENT_TASK_MAX,
  type SubagentUpdate,
} from "@ion/schema";

type Json = Record<string, unknown>;
export type AcpSubagentSource = { harness: string; sessionId: string };

type Status = "pending" | "running" | "detached" | "finished";
type Begin = Extract<SubagentUpdate, { phase: "started" }>;

const object = (value: unknown): Json => (value && typeof value === "object" ? (value as Json) : {});
const text = (value: unknown, max: number): string =>
  typeof value === "string" ? stripControl(value).trim().slice(0, max) : "";
const event = (data: SubagentUpdate): AdapterEvent => ({ type: EV.subagentUpdated, data });

/** Only opencode's native Task maps to ACP kind "think"; Grok reports its literal spawn tool name. */
function nativeCall(u: Json, harness: string): boolean {
  if (harness === "opencode") return u.kind === "think";
  return harness === "grok-build" && u.title === "spawn_subagent";
}

function childInput(input: Json, harness: string): Omit<Begin, "id" | "phase" | "toolId" | "harness"> | null {
  const name = text(input.subagent_type, 160) || text(input.description, 160);
  const task = text(input.prompt, SUBAGENT_TASK_MAX);
  if (!name || !task || (harness === "opencode" && !text(input.subagent_type, 160))) return null;
  return { name, task };
}

function startsDetached(input: Json, harness: string): boolean {
  return harness === "opencode" ? input.background === true : input.run_in_background !== false;
}

/** The completed foreground child identifies the resolved model in metadata scoped to its parent. */
function childModel(metadata: Json, parent: string, completed: boolean): string {
  if (!completed || metadata.parentSessionId !== parent || !text(metadata.sessionId, 512)) return "";
  const model = object(metadata.model);
  const provider = text(model.providerID, 160);
  const name = text(model.modelID, 160);
  return provider && name ? `${provider}/${name}` : "";
}

/** The completed opencode result must name the same child as its metadata. */
function completedFindings(value: unknown, child: unknown): string | null {
  if (typeof value !== "string" || typeof child !== "string") return null;
  const first = `<task id="${child}" state="completed">\n<task_result>\n`;
  const last = "\n</task_result>\n</task>";
  if (!value.startsWith(first) || !value.endsWith(last)) return null;
  return text(value.slice(first.length, -last.length), SUBAGENT_FINDINGS_MAX);
}

function result(u: Json, id: string, scoped: AcpSubagentSource, detached: boolean): AdapterEvent[] {
  const raw = object(u.rawOutput);
  const metadata = object(raw.metadata);
  if (u.status === "failed") {
    const reason = text(raw.error ?? blocksText(u.content) ?? raw.output ?? u.rawOutput, SUBAGENT_REASON_MAX);
    return [event({ id, phase: "finished", status: "failed", ...(reason ? { reason } : {}) })];
  }
  if (detached || (scoped.harness === "opencode" && metadata.background === true)) {
    return [
      event({
        id,
        phase: "finished",
        status: "unknown",
        reason: "The agent started this subagent in the background.",
      }),
    ];
  }
  const output = raw.output ?? blocksText(u.content) ?? u.rawOutput;
  const confirmed = scoped.harness === "opencode" ? completedFindings(output, metadata.sessionId) : null;
  const model = childModel(metadata, scoped.sessionId, confirmed !== null);
  const found = confirmed ?? text(output, SUBAGENT_FINDINGS_MAX);
  return [
    ...(model ? [event({ id, phase: "model", model })] : []),
    event({ id, phase: "finished", status: "done", ...(found ? { findings: found } : {}) }),
  ];
}

/**
 * A subagent launch follows its native tool call ID. The provider may fill in the input after the
 * pending frame. A completed detached dispatch says the launch was accepted, without a child outcome.
 */
export class AcpNativeSubagents {
  private readonly calls = new Map<string, Status>();

  constructor(private readonly source: AcpSubagentSource) {}

  update(u: Json): AdapterEvent[] {
    const toolId = typeof u.toolCallId === "string" && u.toolCallId.length <= 512 ? u.toolCallId : "";
    if (!toolId) return [];
    const status = this.callStatus(toolId, u);
    if (!status || status === "finished") return [];
    const id = `native:${JSON.stringify([this.source.harness, this.source.sessionId, toolId])}`;
    const began = status === "pending" ? this.begin({ u, id, toolId }) : [];
    if (status !== "pending") this.noteBackground(toolId, u.rawInput);
    if (u.status !== "completed" && u.status !== "failed") return began;
    const phase = this.calls.get(toolId);
    this.calls.set(toolId, "finished");
    return phase === "running" || phase === "detached"
      ? [...began, ...result(u, id, this.source, phase === "detached")]
      : began;
  }

  private callStatus(toolId: string, u: Json): Status | undefined {
    const current = this.calls.get(toolId);
    if (current || u.sessionUpdate !== "tool_call" || !nativeCall(u, this.source.harness)) return current;
    this.calls.set(toolId, "pending");
    return "pending";
  }

  private noteBackground(toolId: string, value: unknown): void {
    const input = object(value);
    const background = this.source.harness === "opencode" ? input.background : input.run_in_background;
    if (typeof background === "boolean") this.calls.set(toolId, background ? "detached" : "running");
  }

  private begin({ u, id, toolId }: { u: Json; id: string; toolId: string }): AdapterEvent[] {
    const input = object(u.rawInput);
    const { harness } = this.source;
    const parsed = childInput(input, harness);
    if (!parsed) return [];
    this.calls.set(toolId, startsDetached(input, harness) ? "detached" : "running");
    return [event({ id, phase: "started", toolId, harness, ...parsed })];
  }
}
