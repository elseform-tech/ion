import { describe, expect, it } from "vitest";
import { getHarness } from "../adapters/registry.js";
import type { PluginEvents } from "../hooks/events.js";
import { afterOf } from "./plugin-runs.js";

// Task 5 review, Minor 8: a patch touching several files told plugins' after-tool hooks about its first file only;
// before a tool runs they hear about each file. After it, too: one call per file, their context together.
describe("a multi-file patch after it ran", () => {
  it("tells plugins' after-tool hooks about every file", async () => {
    const seen: string[] = [];
    const ev = {
      after: async (_r: unknown, call: { tool_input: { file_path?: unknown } }) => {
        seen.push(String(call.tool_input.file_path));
        return `ctx ${String(call.tool_input.file_path)}`;
      },
      skipped: async () => {},
    } as unknown as PluginEvents;
    const l = {
      chatId: "c1",
      runId: "r1",
      projectId: "p",
      request: "x",
      harness: "codex",
      h: getHarness("codex")!,
    };
    const patch = "*** Begin Patch\n*** Add File: a.txt\n+hi\n*** Update File: b.txt\n-x\n+y\n*** End Patch";
    const payload = {
      tool_name: "apply_patch",
      tool_input: { command: patch },
      tool_response: "Done",
      cwd: "/w",
    };
    const said = await afterOf(ev, l, payload, { gate: { ranAllowed: () => true } });
    expect(seen).toEqual(["/w/a.txt", "/w/b.txt"]);
    expect(said).toEqual({
      hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "ctx /w/a.txt\n\nctx /w/b.txt" },
    });
  });
});
