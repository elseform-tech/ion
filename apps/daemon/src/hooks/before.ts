import type { CheckedCall, ClaudeCall } from "@ion/adapter-kit";
import { claudeCalls } from "../adapters/registry.js";
import { canon } from "../runs/handoff.js";
import type { AskingRun, BeforeTool } from "../runs/approvals.js";
import type { CheckPoint } from "../runs/hook-memo.js";
import type { Plugins } from "../tools/plugins/index.js";
import type { HookPart } from "./compat.js";
import type { BeforeAnswer, Hooks } from "./index.js";
import type { YourHooks } from "./yours.js";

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

/** How many runs' hook parts are kept at most (the oldest go first), should a run's end go unheard. */
const RUNS_KEPT = 200;

/**
 * Each run's plugin hook parts, checked at its first tool call (Task 3 review, Important 2: every plugin was hashed on
 * every tool call) and again whenever their stamp changes: plugins.json written (on/off, add, remove, a setting) or a
 * file of a plugin with a hook part on changed (re-review, 2026-11-28: a hook you turned off, or whose files changed,
 * ran until the run ended). None at all, unchecked, when no hook part is on. A check that fails isn't kept. Your own
 * hooks on a chat's events come after the plugins' (Task 6), checked the same way.
 */
export function runParts(plugins: Plugins | undefined, yours?: YourHooks) {
  const runs = new Map<string, { stamp: string; parts: Promise<HookPart[]> }>();
  return {
    of(r: { runId: string; harness?: string; projectId?: string }): Promise<HookPart[]> {
      const theirs = !!plugins?.hooksOn();
      const mine = !!yours?.any();
      if (!theirs && !mine) return Promise.resolve([]);
      const stamp = `${theirs ? plugins!.hookStamp() : ""}|${mine ? yours!.stamp() : ""}`;
      const was = runs.get(r.runId);
      if (was?.stamp === stamp) return was.parts;
      const parts = Promise.all([
        theirs ? plugins!.forRun(r.harness ?? "", false).then((p) => p.hooks) : [],
        mine ? yours!.parts(r.projectId ?? null) : [],
      ]).then((x) => x.flat());
      runs.set(r.runId, { stamp, parts });
      parts.catch(() => runs.delete(r.runId));
      if (runs.size > RUNS_KEPT) runs.delete(runs.keys().next().value!);
      return parts;
    },
    forget: (runId: string) => void runs.delete(runId),
  };
}

export type RunParts = ReturnType<typeof runParts>;

/** Two answers on one call: a refusal stands; a check that didn't finish is said; notes are kept. */
function both(yours: BeforeAnswer, theirs: Said): Said {
  if (theirs && "reason" in theirs) return theirs;
  const failed =
    !!(yours && "failed" in yours && yours.failed) || !!(theirs && "failed" in theirs && theirs.failed);
  const all = {
    ...(failed ? { failed: true as const } : {}),
    ...(theirs?.note ? { note: theirs.note } : {}),
    ...(theirs && "ask" in theirs && theirs.ask ? { ask: theirs.ask } : {}),
  };
  return Object.keys(all).length ? all : null;
}

/**
 * What runs before a tool, in the gate's slot after ion's own files and your never (Plan 24 Task 3): your "Before a
 * tool runs" hooks, then the plugins' PreToolUse hooks you turned on, each call in its agent's own names translated to
 * Claude's. Never a plugin's hook on an ion's turn. A plugins list ion can't read is a check that didn't finish.
 */
export function beforeTools(
  hooks: Hooks,
  from: { plugins?: Plugins; yours?: YourHooks },
  parts: RunParts = runParts(from.plugins, from.yours),
): BeforeTool {
  const before: BeforeTool = async (r, call, at) => {
    const yours = await hooks.beforeTool(r, call);
    if (yours && "reason" in yours) return yours;
    if (!(from.plugins || from.yours) || r.chatId.startsWith("ion:")) return yours;
    let list: HookPart[];
    try {
      list = await parts.of(r);
    } catch {
      return both(yours, { failed: true });
    }
    if (!list.length) return yours;
    const calls = callsOf(r, call, at);
    // Text typed into a shell Codex started: a command may come in pieces.
    const split =
      call.toolName === "write_stdin" && typeof call.input.chars === "string" && !!call.input.chars;
    const o = { parts: list, translate: () => calls, ...(split ? { split } : {}) };
    // An exception from the runner is a check that didn't finish (scan, 2026-11-28).
    const said = await Promise.resolve()
      .then(() => hooks.pluginsBefore(r, call, o))
      .catch(() =>
        list.some((p) => p.failClosed)
          ? { reason: "plugins' hooks couldn't run" }
          : { failed: true as const },
      );
    return both(yours, said);
  };
  return Object.assign(before, { key: claudeHookKey, forget: parts.forget });
}
