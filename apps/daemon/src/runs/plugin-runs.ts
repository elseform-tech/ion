import type { AfterCall, HarnessAdapter } from "@ion/adapter-kit";
import { claudeCalls } from "../adapters/registry.js";
import type { EventRun, PluginEvents } from "../hooks/events.js";
import type { AskOpts } from "./queued.js";
import type { Between } from "./retry.js";

/**
 * A run's plugins' hooks on your message, a new agent session and a turn's end (Plan 24 Task 4): UserPromptSubmit
 * once per run, before the message is sent; SessionStart once per run, for its first new agent session (not a resumed
 * one, nor a retry); Stop when its turn ends done, its block one follow-up message, at most 3 in a row.
 */

/** What a run keeps of them: the message's context, and whether a try has started (a session may hold it then). */
export type PluginRunState = { prompt?: string; tried?: true };

/** A run as they see it: its chat, run and project, agent, access, folder, and what you asked. */
type Run = EventRun & { request: string; prompt?: string; noIonTools?: true };

/** UserPromptSubmit, once per run: a block's reason (the run ends there), else null and its context kept. */
export async function promptHooks(ev: PluginEvents | undefined, l: Run, b: Between): Promise<string | null> {
  if (!ev || l.noIonTools) return null;
  const said = await ev.prompt(l, l.prompt ?? l.request).catch(() => ({}));
  if ("block" in said) return said.block;
  if ("context" in said && said.context) b.plugins = { ...b.plugins, prompt: said.context };
  return null;
}

/**
 * The plugins' context for a try's session (coordinator, 2026-11-28): a new session (the run's first, or a retry's)
 * runs SessionStart ("startup") and gets the message's context too; the run's first try resuming the chat's session
 * runs SessionStart ("resume") and gets the message's context; a retry resuming a session this run started has both
 * already, so nothing.
 */
export async function tryContext(
  ev: PluginEvents | undefined,
  l: Run,
  b: Between,
  fresh: boolean,
): Promise<string | undefined> {
  const first = !b.plugins?.tried;
  b.plugins = { ...b.plugins, tried: true };
  if (!fresh && !first) return undefined;
  const source = fresh ? "startup" : "resume";
  const session = ev && !l.noIonTools ? await ev.session(l, source).catch(() => undefined) : undefined;
  return [session, b.plugins.prompt].filter(Boolean).join("\n\n") || undefined;
}

/** How many Stop follow-ups may come in a row. */
const FOLLOW_MAX = 3;

/** Stop follow-ups in a row, by chat: a message of yours starts the count again. */
export class FollowUps {
  private readonly n = new Map<string, number>();

  /** A message was sent in the chat: a follow-up (its place in the row), or yours. */
  noted(chatId: string, followUp?: number): void {
    if (followUp) this.n.set(chatId, followUp);
    else this.n.delete(chatId);
  }

  /** The run's turn ended done: Stop's follow-up message, with its place in the row; none past 3 in a row. */
  async after(ev: PluginEvents | undefined, l: Run) {
    const n = this.n.get(l.chatId) ?? 0;
    if (!ev || l.noIonTools || n >= FOLLOW_MAX) return undefined;
    const f = await ev.stop(l, n > 0).catch(() => undefined);
    return f ? { ...f, n: n + 1 } : undefined;
  }
}

/**
 * A call that ran, from the run's after-tool hook (Plan 24 Task 5): what plugins' PostToolUse hooks add, as Claude's
 * hook output (`additionalContext`, each block fenced and marked as the plugin's); `{}` when nothing.
 */
/** The most files of one patch plugins' after-tool hooks hear about. */
const FILES_MAX = 50;

async function afterTool(
  ev: PluginEvents | undefined,
  l: Run & { harness?: string; viaIon?: string[] },
  call: AfterCall,
): Promise<object> {
  if (!ev || l.noIonTools) return {};
  const servers = [...(l.viaIon ?? []), "ion"];
  // Each of its Claude calls (a patch, one per file, as before it ran; Task 5 review, Minor 8), in one ask: one budget
  // and one charge per tool call, at most 50 files (scan, 2026-11-28).
  const calls = claudeCalls(l.harness ?? "", call, { servers });
  if (calls.length > FILES_MAX) {
    const left = `${calls.length - FILES_MAX} of the patch's ${calls.length} files`;
    await ev.skipped(
      l,
      "PostToolUse",
      `Plugins' after-tool hooks didn't run for ${left}: it touched too many`,
    );
  }
  const context = await ev.after(l, calls.slice(0, FILES_MAX), call.output).catch(() => undefined);
  return context ? { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: context } } : {};
}

/** A run's after-tool hook's payload: what plugins' hooks add for its agent; null when the run or the call isn't one. */
export async function afterOf<
  L extends Run & { harness?: string; viaIon?: string[]; h: { adapter: HarnessAdapter } },
>(
  ev: PluginEvents | undefined,
  l: L | undefined,
  payload: unknown,
  o: {
    gate: { ranAllowed(r: NoInfer<L>, call: AfterCall): boolean; skippedOnce(r: NoInfer<L>): boolean };
    tooLarge?: true;
  },
): Promise<object | null> {
  const { gate } = o;
  // A result too big to read: said on the step, never skipped quietly (Task 5 review, Minor 7).
  // Said once per run, within the same limits as the reports (scan, 2026-11-28).
  if (l && o.tooLarge) {
    const text = "Plugins' after-tool hooks didn't run: the tool's result was over 1 MB";
    if (gate.skippedOnce(l)) await ev?.skipped(l, "PostToolUse", text);
    return {};
  }
  const call = l?.h.adapter.afterCall?.(payload);
  if (!l || !call) return null;
  // Only a call ion's gate allowed in this run, once, within the run's rate (Task 5 review, Minor 3).
  return gate.ranAllowed(l, call) ? afterTool(ev, l, call) : {};
}

/** A Stop hook's follow-up, with its place in the row. */
export type FollowUp = { text: string; shown: string; plugin: string; n: number };

/** A follow-up as it's asked: the plugin's message in the chat, stored as the plugin's; the judge keeps your request. */
export function followUpAsk<A extends object>(
  l: { args: A; chatId: string; request: string },
  f: FollowUp,
): [A & { chatId: string; text: string }, AskOpts] {
  const plugin = { name: f.plugin, hook: "Stop" as const };
  return [
    { ...l.args, chatId: l.chatId, text: f.text },
    { request: l.request, shown: f.shown, followUp: f.n, plugin },
  ];
}
