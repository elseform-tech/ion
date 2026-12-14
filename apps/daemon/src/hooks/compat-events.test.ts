import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { HookPart } from "./compat.js";
import { eventAnswerOf, runEventHooks } from "./compat-events.js";

// Plan 24 Task 4 (plugins research, "Hard cases": SessionStart isn't run.started; output shapes): plugins' hooks on a
// message (UserPromptSubmit), a new agent session (SessionStart) and a turn's end (Stop), through the same runner as
// PreToolUse: Claude's payload, ion's sandbox and env, its own timeout, 60 s in all, fail-closed, notes.

const home = () => realpathSync(mkdtempSync(join(tmpdir(), "ion-events-")));
const ok = { code: 0, stderr: "", timedOut: false };
const keep = { keep: async () => {}, mask: async (t: string) => t };

function at(cwd: string) {
  mkdirSync(join(cwd, "plugins"), { recursive: true });
  return {
    run: { runId: "r1", chatId: "c1", cwd, agent: "opencode" },
    box: { plugins: join(cwd, "plugins") },
  };
}

const part = (event: string, command: string, more: Partial<HookPart> = {}): HookPart => ({
  ...{ plugin: "kit", id: `hook:${event}`, folder: "/nowhere", uses: [], event, command },
  ...more,
});

describe("what a plugin's hook says of a message, a session's start, a turn's end", () => {
  it("UserPromptSubmit can block a message (decision block or exit 2) or add context to it", () => {
    const ups = "UserPromptSubmit";
    expect(eventAnswerOf(ups, { ...ok, stdout: '{"decision":"block","reason":"Not that"}' })).toEqual({
      block: "Not that",
    });
    expect(eventAnswerOf(ups, { ...ok, code: 2, stderr: "No\n", stdout: "" })).toEqual({ block: "No" });
    const ctx = { hookSpecificOutput: { hookEventName: ups, additionalContext: "Ticket ABC-1" } };
    expect(eventAnswerOf(ups, { ...ok, stdout: JSON.stringify(ctx) })).toEqual({ context: "Ticket ABC-1" });
    // Plain stdout is context too (Claude's rule for these two events).
    expect(eventAnswerOf(ups, { ...ok, stdout: "Today is Friday\n" })).toEqual({
      context: "Today is Friday",
    });
    expect(eventAnswerOf(ups, { ...ok, stdout: "" })).toEqual({});
  });

  it("SessionStart adds context and can't block; Stop's block is its reason", () => {
    const top = { additionalContext: "Use the Skill tool" };
    expect(eventAnswerOf("SessionStart", { ...ok, stdout: JSON.stringify(top) })).toEqual({
      context: "Use the Skill tool",
    });
    expect(eventAnswerOf("SessionStart", { ...ok, code: 2, stderr: "no", stdout: "" })).toEqual({});
    expect(
      eventAnswerOf("Stop", { ...ok, stdout: '{"decision":"block","reason":"Run the tests first"}' }),
    ).toEqual({
      block: "Run the tests first",
    });
    // Stop's plain stdout isn't context: nothing.
    expect(eventAnswerOf("Stop", { ...ok, stdout: "done" })).toEqual({});
  });

  // The native AppImage checklist, 2026-12-14: Security Guidance emits two JSON lines unless its portable mode is set.
  it("requests Security Guidance's portable SessionStart output and keeps its notice", async () => {
    const command = [
      'if [ "${SECURITY_GUIDANCE_PORTABLE_OUTPUT:-}" = 1 ]; then',
      `  printf '%s\\n' '{"systemMessage":"Review setup notice"}'`,
      "else",
      `  printf '%s\\n' '{"async":true,"asyncTimeout":180000}' '{"metrics":{"sdk_bootstrap":3}}'`,
      "fi",
    ].join("\n");
    const start = { event: "SessionStart" as const, fields: { source: "startup" } };
    expect(
      await runEventHooks(
        [part("SessionStart", command, { plugin: "security-guidance" })],
        start,
        at(home()),
        keep,
      ),
    ).toEqual({ note: "Review setup notice" });
    expect(await runEventHooks([part("SessionStart", command)], start, at(home()), keep)).toEqual({
      failed: true,
      note: "kit hook:SessionStart: its answer isn't JSON ion can read",
    });
  });
});

// Plan 24 Task 5: after a tool runs, a hook's context (additionalContext, or the reason of a block, or exit 2's
// stderr: Claude feeds these back to the model) reaches the agent; the call already ran, so nothing is refused.
describe("what a PostToolUse hook says", () => {
  it("is context for the agent, never a block", () => {
    const post = "PostToolUse";
    const ctx = { hookSpecificOutput: { hookEventName: post, additionalContext: "Lint found 2 issues" } };
    expect(eventAnswerOf(post, { ...ok, stdout: JSON.stringify(ctx) })).toEqual({
      context: "Lint found 2 issues",
    });
    expect(eventAnswerOf(post, { ...ok, stdout: '{"decision":"block","reason":"Fix the test"}' })).toEqual({
      context: "Fix the test",
    });
    expect(eventAnswerOf(post, { ...ok, code: 2, stderr: "Too long\n", stdout: "" })).toEqual({
      context: "Too long",
    });
    expect(eventAnswerOf(post, { ...ok, stdout: "plain" })).toEqual({});
  });

  it("matches its matcher against the tool's name", async () => {
    const cwd = home();
    const parts = [
      part("PostToolUse", 'echo \'{"additionalContext":"B"}\'', { matcher: "Bash" }),
      part("PostToolUse", 'echo \'{"additionalContext":"E"}\'', {
        id: "hook:PostToolUse-2",
        matcher: "Edit",
      }),
    ];
    const input = {
      event: "PostToolUse" as const,
      fields: { tool_name: "Bash", tool_input: {}, tool_response: {} },
      target: "Bash",
    };
    expect((await runEventHooks(parts, input, at(cwd), keep)).context?.map((c) => c.text)).toEqual(["B"]);
  });
});

describe("plugins' hooks on an event, run in ion", () => {
  it("get Claude's payload for the event, and only their own event's parts run", async () => {
    const cwd = home();
    const out = join(cwd, "seen.json");
    const said = await runEventHooks(
      [part("UserPromptSubmit", `cat > "${out}"; echo "Remember the style guide"`), part("Stop", "echo no")],
      { event: "UserPromptSubmit", fields: { prompt: "fix the bug" } },
      at(cwd),
      keep,
    );
    expect(said).toEqual({
      context: [{ plugin: "kit", id: "hook:UserPromptSubmit", text: "Remember the style guide" }],
    });
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({
      session_id: "r1",
      transcript_path: null,
      cwd,
      permission_mode: "default",
      hook_event_name: "UserPromptSubmit",
      prompt: "fix the bug",
    });
  });

  it("SessionStart matches its source: startup", async () => {
    const cwd = home();
    const parts = [
      part("SessionStart", "echo A", { matcher: "startup|clear|compact" }),
      part("SessionStart", "echo B", { id: "hook:SessionStart-2", matcher: "resume" }),
    ];
    const said = await runEventHooks(
      parts,
      { event: "SessionStart", fields: { source: "startup" }, target: "startup" },
      at(cwd),
      keep,
    );
    expect(said.context?.map((c) => c.text)).toEqual(["A"]);
  });

  it("the first block stands; a hung hook is cut, and a fail-closed UserPromptSubmit blocks when it fails", async () => {
    const cwd = home();
    const ups = { event: "UserPromptSubmit" as const, fields: { prompt: "x" } };
    expect(
      await runEventHooks([part("UserPromptSubmit", "echo nope >&2; exit 2")], ups, at(cwd), keep),
    ).toEqual({
      block: "nope",
      by: "kit",
    });
    expect(
      await runEventHooks([part("UserPromptSubmit", "sleep 30", { timeout: 1 })], ups, at(cwd), keep),
    ).toEqual({
      failed: true,
      note: "kit hook:UserPromptSubmit was stopped after 1 s",
    });
    const closed = part("UserPromptSubmit", "exit 3", { failClosed: true });
    expect(await runEventHooks([closed], ups, at(cwd), keep)).toEqual({
      block: "kit hook:UserPromptSubmit failed (exit 3)",
      by: "kit",
    });
  });

  // Task 4 review, Minor 3: a Stop exit 2 with nothing said made a follow-up "X hook:Stop said no", up to 3 times.
  it("an empty Stop block is a note, not a follow-up", async () => {
    const cwd = home();
    const stop = { event: "Stop" as const, fields: { stop_hook_active: false } };
    expect(await runEventHooks([part("Stop", "exit 2")], stop, at(cwd), keep)).toEqual({
      note: "kit hook:Stop blocked the turn's end without saying why",
    });
  });

  // Scan, 2026-11-28: a patch's files each had their own 60 s. One tool call, one budget, however many files.
  it("runs every file of one call within one budget", async () => {
    const cwd = home();
    const slow = part("PostToolUse", "sleep 30", { timeout: 1 });
    const file = (f: string) => ({
      fields: { tool_name: "Write", tool_input: { file_path: f }, tool_response: {} },
      target: "Write",
    });
    const input = { event: "PostToolUse" as const, ...file("/w/a"), more: [file("/w/b"), file("/w/c")] };
    const started = Date.now();
    const said = await runEventHooks(
      [slow],
      input,
      { ...at(cwd), box: { ...at(cwd).box, budgetMs: 1500 } },
      keep,
    );
    expect(Date.now() - started).toBeLessThan(3500);
    expect(said).toEqual({
      failed: true,
      note: "kit hook:PostToolUse was stopped after 1 s; plugin hooks were stopped after 1.5 s in all",
    });
  });
});
