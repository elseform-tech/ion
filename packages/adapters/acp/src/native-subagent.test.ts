import { EV } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { createAcpState, mapUpdate } from "./map.js";

const state = (harness: string) =>
  createAcpState(["/work"], { exists: () => true, source: { harness, sessionId: "ses_parent" } });
const childEvents = (u: Record<string, unknown>, s: ReturnType<typeof state>) =>
  mapUpdate(u, s).filter((e) => e.type === EV.subagentUpdated);

const taskInput = {
  prompt: "Check refund rounding",
  description: "Refund review",
  subagent_type: "reviewer",
};
const openCall = {
  sessionUpdate: "tool_call",
  toolCallId: "call_1",
  status: "pending",
  kind: "think",
  title: "task",
  rawInput: {},
};
const running = {
  ...openCall,
  sessionUpdate: "tool_call_update",
  status: "in_progress",
  title: "Refund review",
  rawInput: taskInput,
};
const metadata = {
  sessionId: "ses_child",
  parentSessionId: "ses_parent",
  model: { providerID: "test-provider", modelID: "reported-model" },
};
const endCall = {
  ...running,
  status: "completed",
  rawOutput: {
    output: '<task id="ses_child" state="completed">\n<task_result>\nCheck passed.\n</task_result>\n</task>',
    metadata,
  },
};

describe("opencode native task frames (v1.19.6 ACP tool.ts and task.ts)", () => {
  it("joins late inputs and emits the effective child model and findings from a correlated result", () => {
    const s = state("opencode");
    expect(childEvents(openCall, s)).toEqual([]);
    const [start] = childEvents(running, s);
    expect(start?.data).toMatchObject({
      phase: "started",
      toolId: "call_1",
      task: "Check refund rounding",
      name: "reviewer",
      harness: "opencode",
    });
    const id = (start?.data as { id: string }).id;
    expect(childEvents(running, s)).toEqual([]);
    expect(childEvents(endCall, s).map((e) => e.data)).toEqual([
      { id, phase: "model", model: "test-provider/reported-model" },
      { id, phase: "finished", status: "done", findings: "Check passed." },
    ]);
    expect(childEvents(endCall, s)).toEqual([]);
  });

  it("handles parallel calls with the same reviewer name", () => {
    const s = state("opencode");
    const start1 = childEvents({ ...openCall, rawInput: taskInput }, s)[0]?.data as { id: string };
    const start2 = childEvents({ ...openCall, toolCallId: "call_2", rawInput: taskInput }, s)[0]?.data as {
      id: string;
    };
    expect(start1.id).not.toBe(start2.id);
    expect(childEvents({ ...endCall, toolCallId: "call_2" }, s).at(-1)?.data).toMatchObject({
      id: start2.id,
      status: "done",
    });
    const failed = { ...endCall, status: "failed", rawOutput: { metadata, error: "Review process stopped" } };
    expect(childEvents(failed, s).map((e) => e.data)).toEqual([
      { id: start1.id, phase: "finished", status: "failed", reason: "Review process stopped" },
    ]);
  });

  it("does not claim a detached or an unrelated tool completed a subagent", () => {
    const s = state("opencode");
    expect(childEvents({ ...openCall, kind: "other", rawInput: taskInput }, s)).toEqual([]);
    expect(childEvents(endCall, s)).toEqual([]);
    const backgroundCall = {
      ...openCall,
      toolCallId: "call_3",
      rawInput: { ...taskInput, background: true },
    };
    expect(childEvents(backgroundCall, s)[0]?.data).toMatchObject({ phase: "started", toolId: "call_3" });
    expect(childEvents({ ...endCall, toolCallId: "call_3" }, s).map((e) => e.data)).toEqual([
      expect.objectContaining({ phase: "finished", status: "unknown" }),
    ]);

    childEvents({ ...openCall, toolCallId: "call_2", rawInput: taskInput }, s);
    const detached = {
      ...endCall,
      toolCallId: "call_2",
      rawOutput: { ...endCall.rawOutput, metadata: { ...metadata, background: true } },
    };
    expect(childEvents(detached, s).map((e) => e.data)).toEqual([
      expect.objectContaining({ phase: "finished", status: "unknown" }),
    ]);
  });

  it("does not show model metadata when the completed result names a different child", () => {
    const s = state("opencode");
    childEvents({ ...openCall, rawInput: taskInput }, s);
    const end = {
      ...endCall,
      rawOutput: { ...endCall.rawOutput, metadata: { ...metadata, sessionId: "wrong" } },
    };
    expect(childEvents(end, s).map((e) => e.data)).toEqual([
      expect.objectContaining({ phase: "finished", status: "done" }),
    ]);
  });

  it("does not use a model from a different parent or requested in the input", () => {
    const s = state("opencode");
    childEvents({ ...openCall, rawInput: { ...taskInput, model: "requested" } }, s);
    const end = {
      ...endCall,
      rawOutput: { ...endCall.rawOutput, metadata: { ...metadata, parentSessionId: "another" } },
    };
    expect(childEvents(end, s).map((e) => e.data)).toEqual([
      expect.objectContaining({ phase: "finished", status: "done" }),
    ]);
  });
});

describe("Grok Build native task frames (1.0.92 spawn_subagent)", () => {
  const spawn = { ...openCall, kind: "other", title: "spawn_subagent" };
  it("counts a foreground completion without assuming the requested model ran", () => {
    const s = state("grok-build");
    const [start] = childEvents(
      {
        ...spawn,
        rawInput: { ...taskInput, run_in_background: false, model: "requested" },
      },
      s,
    );
    expect(start?.data).toMatchObject({ phase: "started", toolId: "call_1", harness: "grok-build" });
    expect(
      childEvents(
        {
          sessionUpdate: "tool_call_update",
          toolCallId: "call_1",
          status: "completed",
          rawOutput: { output: "Review done." },
        },
        s,
      ).map((e) => e.data),
    ).toEqual([expect.objectContaining({ phase: "finished", status: "done", findings: "Review done." })]);
  });

  it("honors an explicit foreground input that arrives after the call", () => {
    const s = state("grok-build");
    childEvents({ ...spawn, rawInput: taskInput }, s);
    childEvents(
      {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_1",
        status: "in_progress",
        rawInput: { run_in_background: false },
      },
      s,
    );
    const result = childEvents(
      {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_1",
        status: "completed",
        rawOutput: { output: "Review done." },
      },
      s,
    );
    expect(result[0]?.data).toMatchObject({ status: "done", findings: "Review done." });
  });

  it("shows a default-background launch without treating the dispatch acknowledgment as child output", () => {
    const s = state("grok-build");
    const [start] = childEvents({ ...spawn, rawInput: taskInput }, s);
    expect(start?.data).toMatchObject({ phase: "started", toolId: "call_1", harness: "grok-build" });
    const data = childEvents(
      {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_1",
        status: "completed",
        rawOutput: { output: "Subagent started in background." },
      },
      s,
    )[0]?.data;
    expect(data).toMatchObject({
      id: (start?.data as { id: string }).id,
      phase: "finished",
      status: "unknown",
    });
    expect(data).not.toHaveProperty("findings");
  });
});
