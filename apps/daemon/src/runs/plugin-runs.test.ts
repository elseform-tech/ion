import { describe, expect, it } from "vitest";
import { getHarness } from "../adapters/registry.js";
import type { PluginEvents } from "../hooks/events.js";
import { afterOf } from "./plugin-runs.js";

// Task 5 review, Minor 8: a patch touching several files told plugins' after-tool hooks about its first file only;
// before a tool runs they hear about each file. After it, too: one call per file, their context together.
describe("a multi-file patch after it ran", () => {
  const l = {
    chatId: "c1",
    runId: "r1",
    projectId: "p",
    request: "x",
    harness: "codex",
    h: getHarness("codex")!,
  };
  const patchOf = (n: number) =>
    [
      "*** Begin Patch",
      ...Array.from({ length: n }, (_, i) => `*** Add File: f${i}.txt\n+x`),
      "*** End Patch",
    ].join("\n");
  const payload = (n: number) => ({
    tool_name: "apply_patch",
    tool_input: { command: patchOf(n) },
    tool_response: "Done",
    cwd: "/w",
  });

  it("tells plugins' after-tool hooks about every file, in one ask (one budget, one charge)", async () => {
    const asked: string[][] = [];
    const ev = {
      after: async (_r: unknown, calls: { tool_input: { file_path?: unknown } }[]) => {
        asked.push(calls.map((c) => String(c.tool_input.file_path)));
        return "ctx";
      },
      skipped: async () => {},
    } as unknown as PluginEvents;
    let charged = 0;
    const gate = { ranAllowed: () => (charged++, true), skippedOnce: () => true };
    const said = await afterOf(ev, l, payload(2), { gate });
    expect(asked).toEqual([["/w/f0.txt", "/w/f1.txt"]]);
    expect(charged).toBe(1);
    expect(said).toEqual({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "ctx" } });
  });

  it("past 50 files, hears about the first 50 and says the rest were left out", async () => {
    const asked: number[] = [];
    const notes: string[] = [];
    const ev = {
      after: async (_r: unknown, calls: unknown[]) => (asked.push(calls.length), undefined),
      skipped: async (_r: unknown, _e: unknown, text: string) => {
        notes.push(text);
      },
    } as unknown as PluginEvents;
    await afterOf(ev, l, payload(60), { gate: { ranAllowed: () => true, skippedOnce: () => true } });
    expect(asked).toEqual([50]);
    expect(notes).toEqual([
      "Plugins' after-tool hooks didn't run for 10 of the patch's 60 files: it touched too many",
    ]);
  });
});

// Scan, 2026-11-28: the over-1 MB note went around the per-run limit. It's said once per run.
describe("a result too big to read", () => {
  it("is said once per run", async () => {
    let said = 0;
    const ev = {
      skipped: async () => {
        said++;
      },
    } as unknown as PluginEvents;
    const l = {
      chatId: "c1",
      runId: "r1",
      projectId: "p",
      request: "x",
      harness: "codex",
      h: getHarness("codex")!,
    };
    const once = new Set<string>();
    const gate = {
      ranAllowed: () => true,
      skippedOnce: (r: { runId: string }) => !once.has(r.runId) && !!once.add(r.runId),
    };
    for (let i = 0; i < 3; i++) await afterOf(ev, l, undefined, { gate, tooLarge: true });
    expect(said).toBe(1);
  });
});
