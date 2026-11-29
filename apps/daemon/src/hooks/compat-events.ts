import {
  BUDGET_MS,
  basePayload,
  budgetNote,
  type CompatBox,
  type CompatRun,
  failedNote,
  type HookPart,
  isObj,
  type Keeper,
  matches,
  readOut,
  runPart,
  said,
} from "./compat.js";

/**
 * Plugins' hooks on a message, a new agent session and a turn's end (Plan 24 Task 4; plugins research, "Hard cases"),
 * through the PreToolUse runner (compat.ts): Claude's payload, ion's sandbox and env, each part's own timeout, 60 s
 * in all for one event, fail-closed parts, notes.
 */

export type HookEvent = "UserPromptSubmit" | "SessionStart" | "Stop" | "PostToolUse";
/** The event, its own payload fields, and what a matcher is matched against (SessionStart's source). */
/** `named`: only hooks whose matcher is given and fits (SessionStart's "resume": Claude's rule). */
export type EventInput = {
  event: HookEvent;
  fields: Record<string, unknown>;
  target?: string;
  named?: true;
  /** More of the same event within the same budget: a patch's other files, after one tool call (scan, 2026-11-28). */
  more?: { fields: Record<string, unknown>; target?: string }[];
};
/** One hook's context: its plugin, its part and its text. */
export type HookContext = { plugin: string; id: string; text: string };
/**
 * What the event's hooks said: a block (the first stands) and the plugin it's `by`; their context; a note; a check
 * that didn't finish.
 */
export type EventSay = { block?: string; by?: string; context?: HookContext[]; note?: string; failed?: true };

/** Claude's limit on one hook's added context. */
const CONTEXT_MAX = 10_000;

/** What one run said: a block with its reason, context, a note, or a failure. */
type One = { block?: string; context?: string; note?: string; failed?: true };

const text = (s: unknown) => (typeof s === "string" && s.trim() ? s.trim().slice(0, CONTEXT_MAX) : undefined);
const blocks = (event: HookEvent) => event === "UserPromptSubmit" || event === "Stop";
/** After a tool runs, what would block is fed back to the model instead (Claude's rule): context. */
const feedsBack = (event: HookEvent) => event === "PostToolUse";
/** Plain stdout is context only for a message and a session's start (Claude's rule). */
const plainIsContext = (event: HookEvent) => event === "UserPromptSubmit" || event === "SessionStart";

/**
 * What a hook that ran said of its event, in Claude's shapes: exit 2 or `decision: "block"` (or `continue: false`)
 * blocks a message or a turn's end, never a session's start; `additionalContext` (in `hookSpecificOutput` or at the
 * top) is context, and so is plain stdout for a message and a session's start; `systemMessage` is a note.
 */
export function eventAnswerOf(
  event: HookEvent,
  r: { code: number | null; stdout: string; stderr: string; timedOut: boolean; stdoutCut?: boolean },
  strict = false,
): One {
  if (r.code === 2) return exitTwo(event, r.stderr);
  const out = readOut(r, strict);
  if ("decision" in out) return { failed: true, ...(out.note ? { note: out.note } : {}) };
  const t = r.stdout.trim();
  if (!t.startsWith("{")) return plainIsContext(event) && text(t) ? { context: text(t)! } : {};
  return jsonOf(event, out.json);
}

/** Exit 2: a block for a message or a turn's end; its stderr fed back after a tool; nothing at a session's start. */
function exitTwo(event: HookEvent, stderr: string): One {
  if (blocks(event)) return { block: said(stderr) ?? "" };
  const back = feedsBack(event) ? said(stderr) : undefined;
  return back ? { context: back } : {};
}

function jsonOf(event: HookEvent, out: Record<string, unknown>): One {
  const message = said(out.systemMessage);
  const note = message ? { note: message } : {};
  const stop = out.decision === "block" || out.continue === false;
  const reason = said(out.reason) ?? said(out.stopReason) ?? message ?? "";
  if (stop && blocks(event)) return { block: reason };
  if (stop && feedsBack(event) && reason) return { context: reason, ...note };
  const specific = isObj(out.hookSpecificOutput) ? out.hookSpecificOutput : {};
  const context = text(specific.additionalContext) ?? text(out.additionalContext);
  return { ...(context && event !== "Stop" ? { context } : {}), ...note };
}

/** One part on the event: what it said, with its name where it failed; a fail-closed message hook blocks then. */
async function onePart(part: HookPart, input: EventInput, at: { run: CompatRun; box: CompatBox }) {
  const ran = await runPart(part, { ...basePayload(at.run, input.event), ...input.fields }, at.run, at.box);
  let one: One;
  if (!ran || ran.outOfTime) one = { failed: true, note: budgetNote(at.box) };
  else if (ran.result.code !== 0 && ran.result.code !== 2)
    one = { failed: true, note: failedNote(part, ran.result) };
  else one = eventAnswerOf(input.event, ran.result, !!part.failClosed);
  if (one.failed && one.note && ran && !ran.outOfTime && !one.note.startsWith(part.plugin))
    one = { ...one, note: `${part.plugin} ${part.id}: ${one.note}` };
  const closed = one.failed && part.failClosed && input.event === "UserPromptSubmit";
  return {
    one: closed ? { block: one.note ?? `${part.plugin} ${part.id} failed` } : one,
    result: ran?.result,
  };
}

/** The parts for this event whose matcher fits (only SessionStart's is matched, against its source). */
const forEvent = (parts: HookPart[], input: EventInput) =>
  parts.filter(
    (p) =>
      p.event === input.event &&
      (!input.named || !!p.matcher) &&
      (input.target === undefined || matches(p.matcher, input.target)),
  );

/**
 * The run's plugin hooks on an event, in turn: the first block stands (masked); else their context, notes, and
 * whether one didn't finish. Each run is kept (`hook.ran`).
 */
export async function runEventHooks(
  parts: HookPart[],
  input: EventInput,
  at: { run: CompatRun; box: CompatBox },
  k: Keeper,
): Promise<EventSay> {
  const box = { ...at.box, deadline: Date.now() + (at.box.budgetMs ?? BUDGET_MS) };
  const said: (One & { part: HookPart })[] = [];
  const each = [input, ...(input.more ?? []).map((m) => ({ ...input, ...m, more: undefined }))];
  for (const [p, one_] of each.flatMap((i) => forEvent(parts, i).map((p) => [p, i] as const))) {
    const { one, result } = await onePart(p, one_, { run: at.run, box });
    if (result) await k.keep(`${p.plugin}:${p.id}`.slice(0, 64), result);
    // A turn's end blocked without a word: nothing to follow up with, a note (Task 4 review, Minor 3).
    if (one.block === "" && one_.event === "Stop")
      one.note = `${p.plugin} ${p.id} blocked the turn's end without saying why`;
    else if (one.block !== undefined)
      return { block: await k.mask(one.block || `${p.plugin} ${p.id} said no`), by: p.plugin };
    said.push({ ...one, part: p });
  }
  return together(said, k);
}

/** What the hooks said together, none blocking: their context (masked), notes, and whether one didn't finish. */
async function together(said: (One & { part: HookPart })[], k: Keeper): Promise<EventSay> {
  const context: HookContext[] = [];
  for (const o of said)
    if (o.context) context.push({ plugin: o.part.plugin, id: o.part.id, text: await k.mask(o.context) });
  const notes = [...new Set(said.flatMap((o) => (o.note ? [o.note] : [])))];
  const note = notes.length ? { note: (await k.mask(notes.join("; "))).slice(0, 1000) } : {};
  const failed = said.some((o) => o.failed) ? { failed: true as const } : {};
  return { ...(context.length ? { context } : {}), ...note, ...failed };
}
