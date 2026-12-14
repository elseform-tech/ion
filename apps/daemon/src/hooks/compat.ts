import { type ClaudeCall, isStandardEnv, type RunSandbox, withPaths } from "@ion/adapter-kit";
import { type PluginUse, stripControl } from "@ion/schema";
import { type HookResult, runHook } from "../workspace/hooks.js";

/**
 * A Claude-format plugin's hooks, run in ion's gate for every agent (Plan 24 Task 3; docs/research/
 * plugins-across-agents.md, "Hard cases" and "Security"): each gets Claude's payload for the call (translated by the
 * agent's adapter), with no transcript and no ion keys, in ion's hook sandbox with the plugin's folder read-only and,
 * unless its part is allowed it, no network; its own timeout, capped at 60 s. It can refuse a call; it never allows
 * one past ion's rules.
 */

/** A hook part as a run gets it (`Plugins.forRun().hooks`): what it runs and where its plugin is. */
export type HookPart = {
  plugin: string;
  id: string;
  /** The plugin as fetched, in ion's plugins folder: `CLAUDE_PLUGIN_ROOT`. */
  folder: string;
  uses: PluginUse[];
  event: string;
  matcher?: string;
  command: string;
  /** Seconds, as the plugin asks. */
  timeout?: number;
  /** It refuses the call when it fails (cut, crashed, an answer ion can't read): your setting, off by default. */
  failClosed?: true;
  /** Its files' hash: what you let out of the sandbox is tied to it. */
  hash?: string;
};

/** The run asking: its id (the hook's `session_id`), its worktree (`cwd`), its agent and access. */
export type CompatRun = {
  runId: string;
  chatId: string;
  cwd: string;
  agent: string;
  access?: "auto" | "full";
  /** The call types into a running shell (Codex's write_stdin): a command may come in pieces. */
  split?: boolean;
};

/**
 * Where it runs: ion's hook sandbox (the worktree writable), ion's plugins folder, ion's list of live hooks.
 * `budgetMs`: how long all of one call's plugin hooks may take together (60 s); `deadline`: when that runs out.
 */
export type CompatBox = {
  sandbox?: RunSandbox;
  plugins: string;
  live?: Set<number>;
  budgetMs?: number;
  deadline?: number;
  /** Each part's own sandbox and temp folder (#58's worktree sandbox; its TMPDIR), removed when the part ends. */
  perPart?: (part: HookPart) => { sandbox: RunSandbox; tmp: string; done: (lingering?: boolean) => void };
  /** Each part's run, once it ended: ion asks about one its sandbox blocked (the user, 2026-11-29). */
  ran?: (part: HookPart, r: HookResult) => void;
  /** A sandbox that writes nothing, for a part whose own can't be made. */
  nothing?: RunSandbox;
};

/** `ask`: the hook asks before the call runs (`permissionDecision: "ask"`), with its reason. */
export type CompatAnswer = {
  decision: "allow" | "deny";
  reason?: string;
  note?: string;
  failed?: true;
  ask?: string;
};
/** What the run's plugin hooks say of a call: a refusal; or a check that didn't finish, a question, a note; or nothing. */
export type PluginSay =
  | { reason: string; note?: string }
  | { failed?: true; note?: string; ask?: string }
  | null;

/** The most a plugin's hook may take, in seconds (Global Constraints), and what it gets when it asks for none. */
const CAP_S = 60;
/** How long all of one call's plugin hooks may take together (Task 3 review, Minor 1). */
export const BUDGET_MS = 60_000;
const REASON_MAX = 300;
/** How much of a step's note is kept (approval.resolved's limit). */
const NOTE_MAX = 1000;

/** How long the hook may run: its own timeout, capped at 60 s. */
export const limitOf = (p: HookPart): number => Math.min(p.timeout ?? CAP_S, CAP_S) * 1000;

/** Claude's matcher: none, "" or "*" is every tool; else the whole tool name, as a pattern (or as text if not one). */
export function matches(matcher: string | undefined, tool: string): boolean {
  if (!matcher || matcher === "*") return true;
  try {
    return new RegExp(`^(?:${matcher})$`).test(tool);
  } catch {
    return matcher === tool;
  }
}

/**
 * Claude's PreToolUse payload: honest values for what ion has (its run as the session, the worktree as `cwd`, the
 * access as Claude's permission mode) and null for Claude's transcript, which ion doesn't have (Review Focus 5).
 */
export const payloadOf = (call: ClaudeCall, run: CompatRun) => ({
  ...basePayload(run, "PreToolUse"),
  tool_name: call.tool_name,
  tool_input: call.tool_input,
});

/** What every event's payload starts with (Claude's common fields, honest values or null). */
export const basePayload = (run: CompatRun, event: string) => ({
  session_id: run.runId,
  transcript_path: null,
  cwd: run.cwd,
  permission_mode: run.access === "full" ? "bypassPermissions" : "default",
  hook_event_name: event,
});

export const said = (s: unknown): string | undefined => {
  if (typeof s !== "string") return undefined;
  const t = stripControl(s).replace(/\s+/g, " ").trim().slice(0, REASON_MAX);
  return t || undefined;
};
export const isObj = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);

function jsonOf(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * What a hook that ran said, in Claude's shapes (research, "Hook output shapes"): exit 2 refuses with its stderr;
 * otherwise its JSON on stdout refuses with `permissionDecision: "deny"`, `decision: "block"` or `continue: false`.
 * An allow or ask doesn't refuse (ion's rules still decide); a `systemMessage` that doesn't refuse is a note.
 */
export function answerOf(
  r: Pick<HookResult, "code" | "stdout" | "stderr" | "timedOut" | "stdoutCut">,
  strict = false,
): CompatAnswer {
  if (r.code === 2) return { decision: "deny", ...some({ reason: said(r.stderr) }) };
  const out = readOut(r, strict);
  return "decision" in out ? out : jsonAnswer(out.json);
}

/**
 * Its JSON on stdout; an answer ion can't read whole (cut, or `{` but not JSON) is a check that didn't finish, never
 * a plain allow (Task 3 review, Important 1). `strict` (a part set to refuse when it fails): any output not JSON.
 */
export function readOut(
  r: Pick<HookResult, "stdout" | "stdoutCut">,
  strict: boolean,
): CompatAnswer | { json: Record<string, unknown> } {
  if (r.stdoutCut) return { decision: "allow", failed: true, note: "it answered more than ion reads" };
  const text = r.stdout.trim();
  const json = jsonOf(text);
  // Plain text is an allow (Claude's rule), but not from a part set to refuse when it fails (scan, 2026-11-28).
  if (!json && (text.startsWith("{") || (strict && text)))
    return { decision: "allow", failed: true, note: "its answer isn't JSON ion can read" };
  return { json: json ?? {} };
}

function jsonAnswer(out: Record<string, unknown>): CompatAnswer {
  const specific = isObj(out.hookSpecificOutput) ? out.hookSpecificOutput : {};
  const message = said(out.systemMessage);
  if (specific.permissionDecision === "deny")
    return { decision: "deny", ...some({ reason: said(specific.permissionDecisionReason) ?? message }) };
  if (out.decision === "block") return { decision: "deny", ...some({ reason: said(out.reason) ?? message }) };
  if (out.continue === false)
    return { decision: "deny", ...some({ reason: said(out.stopReason) ?? message }) };
  if (specific.permissionDecision === "ask")
    return { decision: "allow", ask: said(specific.permissionDecisionReason) ?? message ?? "" };
  return { decision: "allow", ...some({ note: message }) };
}

const some = <T extends Record<string, string | undefined>>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: string };

/**
 * Its environment: the variables any command needs (PATH, home, locale, temp…), `CLAUDE_PLUGIN_ROOT` and
 * `CLAUDE_PROJECT_DIR` (only Claude's: superpowers picks its output by which `*_PLUGIN_ROOT` is set), and no
 * `.pyc` files. Nothing of ion's: no key, no gate, no ION_* at all.
 */
function envOf(
  part: HookPart,
  run: CompatRun,
  base: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const std = Object.entries(base).filter(
    (e): e is [string, string] =>
      e[1] !== undefined && isStandardEnv(e[0]) && !e[0].startsWith("ION_") && !e[0].startsWith("__CF_"),
  );
  return {
    ...Object.fromEntries(std),
    CLAUDE_PLUGIN_ROOT: part.folder,
    CLAUDE_PROJECT_DIR: run.cwd,
    PYTHONDONTWRITEBYTECODE: "1",
    // Security Guidance's startup hook emits two JSON records in Claude Code mode. Ion reads one response.
    ...(part.plugin === "security-guidance" && part.event === "SessionStart"
      ? { SECURITY_GUIDANCE_PORTABLE_OUTPUT: "1" }
      : {}),
  };
}

/**
 * ion's hook sandbox, and for a plugin's hook: its plugin's folder readable (it's in ion's folders), nothing in ion's
 * plugins folder writable (a `__pycache__` there would turn the plugin off), and no network unless its part uses it.
 */
export function sandboxOf(part: HookPart, box: CompatBox): RunSandbox | undefined {
  // Under bubblewrap noWrite binds a path back over the tmpfs hiding ion's folders (readable): denied there already.
  const noWrite = box.sandbox?.kind === "bwrap" ? [] : [box.plugins];
  const sb = withPaths(box.sandbox, { read: [part.folder], noWrite });
  if (!sb || part.uses.includes("network")) return sb;
  return { ...sb, paths: { ...sb.paths, noNetwork: true } };
}

/** The note for a hook that didn't finish: cut at its time, or failed. */
export function failedNote(part: HookPart, r: HookResult): string {
  const name = `${part.plugin} ${part.id}`;
  if (r.timedOut) return `${name} was stopped after ${limitOf(part) / 1000} s`;
  return r.code === null ? `${name} couldn't start` : `${name} failed (exit ${r.code})`;
}

/** The note when the call's time for plugin hooks ran out (Task 3 review, Minor 1). */
export const budgetNote = (box: CompatBox) =>
  `plugin hooks were stopped after ${(box.budgetMs ?? BUDGET_MS) / 1000} s in all`;
const outOfTime = (box: CompatBox): CompatAnswer => ({
  decision: "allow",
  failed: true,
  note: budgetNote(box),
});

/**
 * One run of the hook on one Claude call, within its own time and what's left of the call's: what it said, or the
 * note when it didn't finish. None left: it isn't run (`result` null).
 */
async function runOnce(part: HookPart, call: ClaudeCall, run: CompatRun, box: CompatBox) {
  const ran = await runPart(part, payloadOf(call, run), run, box);
  if (!ran) return { answer: closed(part, outOfTime(box)), result: null };
  const answer = ran.outOfTime ? outOfTime(box) : answerFor(part, ran.result);
  return { answer: closed(part, answer), result: ran.result };
}

/**
 * Runs a plugin's hook with this payload on stdin, in its sandbox and env, within its own time and what's left of
 * the call's (`box.deadline`): its result, and whether that ran out (`outOfTime`); null when none was left.
 */
export async function runPart(part: HookPart, payload: object, run: CompatRun, box: CompatBox) {
  const left = (box.deadline ?? Number.POSITIVE_INFINITY) - Date.now();
  if (left <= 0) return null;
  const own = ownBox(part, box);
  if (!own) return { result: NOT_STARTED, outOfTime: false };
  const limitMs = Math.min(limitOf(part), left);
  let lingering = false;
  try {
    const result = await runHook({
      run: part.command,
      stdin: JSON.stringify(payload),
      env: { ...envOf(part, run), ...(own.tmp ? { TMPDIR: own.tmp, TMP: own.tmp, TEMP: own.tmp } : {}) },
      cwd: run.cwd,
      limitMs,
      ...(box.live ? { live: box.live } : {}),
      ...withSandbox(sandboxOf(part, { ...box, ...withSandbox(own.sandbox) })),
    });
    lingering = !!result.lingering;
    box.ran?.(part, result);
    return { result, outOfTime: result.timedOut && limitMs < limitOf(part) };
  } finally {
    own.done(lingering);
  }
}

/** A run that couldn't start (no sandbox to be had for a part that refuses when it fails). */
const NOT_STARTED: HookResult = { code: null, ms: 0, tail: "", stderr: "", stdout: "", timedOut: false };

/**
 * The part's own sandbox and temp folder (scan, 2026-11-28: one per part, never shared), removed when it ends. With
 * none to be had (its temp folder can't be made), it writes nothing; a part that refuses when it fails doesn't run.
 */
function ownBox(
  part: HookPart,
  box: CompatBox,
): { sandbox?: RunSandbox; tmp?: string; done: (lingering?: boolean) => void } | null {
  if (!box.perPart) return { ...withSandbox(box.sandbox), done: () => {} };
  try {
    return box.perPart(part);
  } catch {
    // Never the broad sandbox: a write-nothing one, else the part doesn't run (scan, 2026-11-28).
    if (part.failClosed || !box.nothing) return null;
    return { sandbox: box.nothing, done: () => {} };
  }
}

/** A failure of a hook set to refuse when it fails is its refusal, with the note as its reason (Minor 8). */
const closed = (part: HookPart, a: CompatAnswer): CompatAnswer =>
  part.failClosed && a.failed
    ? { decision: "deny", reason: a.note ?? `${part.plugin} ${part.id} failed` }
    : a;

/** What a run of the hook said, with its name where something went wrong or it asks. */
function answerFor(part: HookPart, r: HookResult): CompatAnswer {
  if (r.code !== 0 && r.code !== 2) return { decision: "allow", note: failedNote(part, r), failed: true };
  const a = answerOf(r, !!part.failClosed);
  const name = `${part.plugin} ${part.id}`;
  if (a.failed && a.note) return { ...a, note: `${name}: ${a.note}` };
  if (a.ask !== undefined) return { ...a, ask: a.ask ? `${name} asks: ${a.ask}` : `${name} asks first` };
  return a;
}

/**
 * One plugin hook on a call (each of its Claude calls it matches; a patch is one per file): the first refusal stands.
 * A hook that's cut or fails lets the call go on, said on the step (`failed`: Auto is told a check didn't finish).
 * `ran`: each run of the hook, to keep.
 */
export async function runCompatHook(
  part: HookPart,
  calls: ClaudeCall[],
  run: CompatRun,
  box: CompatBox,
): Promise<{ answer: CompatAnswer | null; ran: HookResult[] }> {
  const ran: HookResult[] = [];
  const said: CompatAnswer[] = [];
  const matched = matchedOf(part, calls);
  const typed = splitRefusal(part, run, matched);
  if (typed) return { answer: typed, ran };
  for (const call of matched) {
    const { answer, result } = await runOnce(part, call, run, box);
    if (result) ran.push(result);
    if (answer.decision === "deny") return { answer: { ...answer, ...noteOf(said) }, ran };
    said.push(answer);
    if (!result) break;
  }
  return { answer: said.length ? allOf(said) : null, ran };
}

/** The Claude calls this hook is for: its event is PreToolUse and its matcher fits. */
const matchedOf = (part: HookPart, calls: ClaudeCall[]) =>
  part.event === "PreToolUse" ? calls.filter((c) => matches(part.matcher, c.tool_name)) : [];

/** A command typed in pieces can dodge a pattern hook: a part set to refuse when it fails refuses it (re-review). */
function splitRefusal(part: HookPart, run: CompatRun, matched: ClaudeCall[]): CompatAnswer | null {
  if (!run.split || !part.failClosed || !matched.length) return null;
  return {
    decision: "deny",
    reason: `${part.plugin} ${part.id} can't see a command typed in pieces into a running shell`,
  };
}

/** What a hook's runs said together, none refusing: their notes, a failure, what they ask. */
function allOf(said: CompatAnswer[]): CompatAnswer {
  const asks = said.flatMap((a) => (a.ask ? [a.ask] : []));
  const ask = asks.length ? { ask: [...new Set(asks)].join("; ") } : {};
  return { decision: "allow", ...noteOf(said), ...failedOf(said), ...ask };
}

/** Where plugins' hooks keep each run (`hook.ran`), and mask what's kept and told. */
export type Keeper = {
  keep(hookId: string, r: HookResult): Promise<unknown>;
  mask(text: string): Promise<string>;
};

/** What the step shows besides: what the hooks noted, masked and cut to approval.resolved's limit. */
async function notesOf(said: CompatAnswer[], k: Keeper): Promise<{ note?: string }> {
  const n = noteOf(said).note;
  return n ? { note: (await k.mask(n)).slice(0, NOTE_MAX) } : {};
}

/**
 * The run's plugin hooks on a call, in turn: the first refusal stands, with its reason (masked); else a check that
 * didn't finish, or a note, or nothing to say.
 */
export async function runPluginHooks(
  parts: HookPart[],
  calls: ClaudeCall[],
  at: { run: CompatRun; box: CompatBox },
  k: Keeper,
): Promise<PluginSay> {
  const said: CompatAnswer[] = [];
  const box = { ...at.box, deadline: Date.now() + (at.box.budgetMs ?? BUDGET_MS) };
  for (const p of parts) {
    const { answer, ran } = await runCompatHook(p, calls, at.run, box);
    for (const r of ran) await k.keep(`${p.plugin}:${p.id}`.slice(0, 64), r);
    if (answer?.decision === "deny") {
      const reason = await k.mask(answer.reason ?? `${p.plugin} ${p.id} said no`);
      return { reason, ...(await notesOf(said, k)) };
    }
    if (answer) said.push(answer);
  }
  const notes = await notesOf(said, k);
  const asks = said.flatMap((a) => (a.ask ? [a.ask] : []));
  const ask = asks.length ? { ask: (await k.mask(asks.join("; "))).slice(0, NOTE_MAX) } : {};
  const failed = said.some((a) => a.failed) ? { failed: true as const } : {};
  const all = { ...failed, ...notes, ...ask };
  return Object.keys(all).length ? all : null;
}

const withSandbox = (sandbox: RunSandbox | undefined) => (sandbox ? { sandbox } : {});
const noteOf = (said: CompatAnswer[]) => {
  // Each note once, however many parts or files said it.
  const notes = [...new Set(said.flatMap((a) => (a.note ? a.note.split("; ") : [])))];
  return notes.length ? { note: notes.join("; ") } : {};
};
const failedOf = (said: CompatAnswer[]) => (said.some((a) => a.failed) ? { failed: true as const } : {});
