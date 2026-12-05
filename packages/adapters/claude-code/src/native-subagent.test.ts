import { EV } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { createMapState, mapSdkMessage } from "./map.js";

const state = () => createMapState({ cwd: "/work", effort: null, authMethod: "Signed in" });
const childEvents = (u: Record<string, unknown>, s: ReturnType<typeof state>) =>
  mapSdkMessage(u, s).filter((e) => e.type === EV.subagentUpdated);

const start = {
  type: "system",
  subtype: "task_started",
  task_id: "agent_1",
  run_id: "run_1",
  tool_use_id: "toolu_1",
  session_id: "session_1",
  task_type: "local_agent",
  description: "Refund review",
  prompt: "Check refund rounding",
  subagent_type: "reviewer",
};
const note = {
  type: "system",
  subtype: "task_notification",
  task_id: start.task_id,
  run_id: start.run_id,
  session_id: start.session_id,
  status: "completed",
  summary: "Check passed.",
};

describe("Claude Agent SDK 0.3.332 native task lifecycle", () => {
  it("connects notifications to the local agent task and does not infer a model", () => {
    const s = state();
    const [began] = childEvents(start, s);
    expect(began?.data).toMatchObject({
      phase: "started",
      name: "reviewer",
      task: "Check refund rounding",
      toolId: "toolu_1",
      harness: "claude-code",
    });
    const id = (began?.data as { id: string }).id;
    expect(childEvents(start, s)).toEqual([]);
    expect(childEvents(note, s).map((e) => e.data)).toEqual([
      { id, phase: "finished", status: "done", findings: "Check passed." },
    ]);
    expect(childEvents(note, s)).toEqual([]);
  });

  it("ignores notifications for a shell, ambient tasks and an unmatched provider task", () => {
    const s = state();
    expect(childEvents({ ...start, task_type: "local_bash" }, s)).toEqual([]);
    expect(childEvents({ ...start, ambient: true }, s)).toEqual([]);
    expect(childEvents(note, s)).toEqual([]);
  });

  it("does not conflate a resumed execution with a notification for its previous execution", () => {
    const s = state();
    const [old] = childEvents(start, s);
    const [newer] = childEvents({ ...start, run_id: "run_2" }, s);
    expect(old?.data).not.toEqual(newer?.data);
    expect(childEvents(note, s)).toEqual([]);
    expect(
      childEvents({ ...note, run_id: "run_2", status: "failed", summary: "Could not read the file." }, s)[0]
        ?.data,
    ).toMatchObject({
      id: (newer?.data as { id: string }).id,
      status: "failed",
      reason: "Could not read the file.",
    });
  });
});
