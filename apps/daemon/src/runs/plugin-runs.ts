import type { EventRun, PluginEvents } from "../hooks/events.js";
import type { Between } from "./retry.js";

/**
 * A run's plugins' hooks on your message, a new agent session and a turn's end (Plan 24 Task 4): UserPromptSubmit
 * once per run, before the message is sent; SessionStart once per run, for its first new agent session (not a resumed
 * one, nor a retry); Stop when its turn ends done, its block one follow-up message, at most 3 in a row.
 */

/** What a run keeps of them: the message's context (each try that sends the message gets it), and the session's. */
export type PluginRunState = { prompt?: string; session?: true };

/** A run as they see it: its chat, run and project, agent, access, folder, and what you asked. */
type Run = EventRun & { request: string };

/** UserPromptSubmit, once per run: a block's reason (the run ends there), else null and its context kept. */
export async function promptHooks(ev: PluginEvents | undefined, l: Run, b: Between): Promise<string | null> {
  if (!ev) return null;
  const said = await ev.prompt(l, l.request).catch(() => ({}));
  if ("block" in said) return said.block;
  if ("context" in said && said.context) b.plugins = { ...b.plugins, prompt: said.context };
  return null;
}

/** SessionStart, for the run's first new agent session only: its context, or none. */
export async function sessionHooks(
  ev: PluginEvents | undefined,
  l: Run,
  b: Between,
): Promise<string | undefined> {
  if (!ev || b.plugins?.session) return undefined;
  b.plugins = { ...b.plugins, session: true };
  return ev.session(l).catch(() => undefined);
}

/** The plugins' context for a try: its new session's, then the message's. */
export const contextFor = (b: Between, session?: string): string | undefined =>
  [session, b.plugins?.prompt].filter(Boolean).join("\n\n") || undefined;

/** A start's instructions with the plugins' context after ion's own. */
export function withContext<T extends { instructions?: string }>(o: T, context?: string): T {
  if (!context) return o;
  return { ...o, instructions: o.instructions ? `${o.instructions}\n\n${context}` : context };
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
    if (!ev || n >= FOLLOW_MAX) return undefined;
    const f = await ev.stop(l, n > 0).catch(() => undefined);
    return f ? { ...f, n: n + 1 } : undefined;
  }
}
