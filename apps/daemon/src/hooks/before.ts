import type { CheckedCall, ClaudeCall } from "@ion/adapter-kit";
import { claudeCalls } from "../adapters/registry.js";
import { canon } from "../runs/handoff.js";
import type { AskingRun, BeforeTool } from "../runs/approvals.js";
import type { CheckPoint } from "../runs/hook-memo.js";
import type { Plugins } from "../tools/plugins/index.js";
import type { BeforeAnswer, Hooks } from "./index.js";

type Said = Awaited<ReturnType<BeforeTool>>;

/** A call named Claude's way: a command by its command alone (a hook and a prompt add other fields), else whole. */
const claudeKey = (calls: ClaudeCall[]) =>
  canon(
    calls.map((c) =>
      c.tool_name === "Bash" ? [c.tool_name, c.tool_input.command] : [c.tool_name, c.tool_input],
    ),
  );

/** A call in Claude's names, by its agent's adapter (`servers`: the run's, ion's own too). */
const callsOf = (r: AskingRun, call: CheckedCall, at?: CheckPoint) =>
  claudeCalls(r.harness ?? "", call, { servers: [...(r.viaIon ?? []), "ion"], ...(at ? { at } : {}) });

/**
 * What #56's once-per-call memo keys your hooks and plugins' hooks on: the call in Claude's names, so one call its agent
 * names two ways is one call (live check, 2026-11-28: opencode's gate plugin says `bash`, its permission prompt
 * `execute`, and both kinds of hooks ran twice). The memo keeps it per chat and run.
 */
export const claudeHookKey = (r: AskingRun, call: CheckedCall, at: CheckPoint): string =>
  claudeKey(callsOf(r, call, at));

/** Two answers on one call: a refusal stands; a check that didn't finish is said; notes are kept. */
function both(yours: BeforeAnswer, theirs: Said): Said {
  if (theirs && "reason" in theirs) return theirs;
  const failed = !!(yours && "failed" in yours) || !!(theirs && "failed" in theirs);
  const note = theirs?.note;
  if (failed) return { failed: true, ...(note ? { note } : {}) };
  return note ? { note } : null;
}

/**
 * What runs before a tool, in the gate's slot after ion's own files and your never (Plan 24 Task 3): your "Before a
 * tool runs" hooks, then the plugins' PreToolUse hooks you turned on, each call in its agent's own names translated to
 * Claude's. Never a plugin's hook on an ion's turn. A plugins list ion can't read is a check that didn't finish.
 */
export function beforeTools(hooks: Hooks, from: { plugins?: Plugins }): BeforeTool {
  const { plugins } = from;
  const before: BeforeTool = async (r, call, at) => {
    const yours = await hooks.beforeTool(r, call);
    if (yours && "reason" in yours) return yours;
    if (!plugins || r.chatId.startsWith("ion:")) return yours;
    const harness = r.harness ?? "";
    let parts;
    try {
      parts = (await plugins.forRun(harness, false)).hooks;
    } catch {
      return both(yours, { failed: true });
    }
    const calls = callsOf(r, call, at);
    return both(yours, await hooks.pluginsBefore(r, call, { parts, translate: () => calls }));
  };
  return Object.assign(before, { key: claudeHookKey });
}
