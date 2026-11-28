import type { ClaudeCall } from "@ion/adapter-kit";
import { claudeCalls } from "../adapters/registry.js";
import { canon } from "../runs/handoff.js";
import { HookMemo } from "../runs/hook-memo.js";
import type { BeforeTool } from "../runs/approvals.js";
import type { Plugins } from "../tools/plugins/index.js";
import type { BeforeAnswer, Hooks } from "./index.js";

type Said = Awaited<ReturnType<BeforeTool>>;

/**
 * A call as plugins' hooks see it, named Claude's way: a command by its command alone (an agent's hook and its
 * permission prompt add other fields), anything else by its whole input. Plugins' hooks run once for it, wherever ion
 * checks it (live check, 2026-11-28: opencode's hook says `bash`, its prompt `execute`, so the gate's own key differs).
 */
const claudeKey = (calls: ClaudeCall[]) =>
  canon(
    calls.map((c) =>
      c.tool_name === "Bash" ? [c.tool_name, c.tool_input.command] : [c.tool_name, c.tool_input],
    ),
  );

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
  const memo = new HookMemo<Said>();
  return async (r, call, at) => {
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
    const servers = [...(r.viaIon ?? []), "ion"];
    const calls = claudeCalls(harness, call, { servers, ...(at ? { at } : {}) });
    const ask = () => hooks.pluginsBefore(r, call, { parts, translate: () => calls });
    return both(yours, await memo.once(r, { key: claudeKey(calls), at: at ?? "gate" }, ask));
  };
}
