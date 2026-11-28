import { claudeCalls } from "../adapters/registry.js";
import type { BeforeTool } from "../runs/approvals.js";
import type { Plugins } from "../tools/plugins/index.js";
import type { BeforeAnswer, Hooks } from "./index.js";

type Said = Awaited<ReturnType<BeforeTool>>;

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
    const translate = (c: typeof call) => claudeCalls(harness, c, { servers, ...(at ? { at } : {}) });
    return both(yours, await hooks.pluginsBefore(r, call, { parts, translate }));
  };
}
