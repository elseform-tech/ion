import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CheckedCall,
  claudeBash,
  claudeByKind,
  type ClaudeCall,
  claudePatch,
  ownInput,
  resultText,
} from "@ion/adapter-kit";
import type { AfterCall, GateCall } from "@ion/adapter-kit";

type Kind = GateCall["kind"];
const str = (x: unknown) => (typeof x === "string" ? x : null);
const obj = (x: unknown) => (x && typeof x === "object" ? (x as Record<string, unknown>) : null);

/** ion's hook script (plain JS, no imports from ion): sends each tool call to ion's gate, denies unless allowed. */
export const GATE_HOOK = fileURLToPath(new URL("../hook/ion-gate.mjs", import.meta.url));
/** ion's after-tool hook script (Plan 24 Task 5): sends each call that ran to ion, prints what ion adds. */
export const AFTER_HOOK = fileURLToPath(new URL("../hook/ion-after.mjs", import.meta.url));

/** A word for a POSIX shell: single-quoted, any single quote closed, escaped and reopened. */
const shellWord = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

/** The command Codex runs for ion's hook: this Node, ion's script. The gate's address comes in ION_GATE_URL. */
export function hookCommand(node = process.execPath, script = GATE_HOOK): string {
  return `${shellWord(node)} ${shellWord(script)}`;
}

/** What Codex calls a hook it was given with `-c` and the hash it trusts it by (from its `hooks/list`). */
export type HookTrust = { key: string; hash: string };

/**
 * `-c` overrides that give Codex ion's PreToolUse hook for every tool (session flags: nothing is written to your
 * Codex folder), and trust exactly that hook once its hash is known. `off`: your own hooks, by key, turned off for
 * this session (one `hooks.state` table: a second `-c hooks.state=` would replace the first). TOML strings are JSON
 * strings here.
 */
export function hookArgs(trust: HookTrust[], off: string[] = []): string[] {
  const hook = `{type="command",command=${JSON.stringify(hookCommand())},timeout=300}`;
  const after = `{type="command",command=${JSON.stringify(hookCommand(process.execPath, AFTER_HOOK))},timeout=120}`;
  const args = [
    ...["-c", `hooks.PreToolUse=[{matcher="*",hooks=[${hook}]}]`],
    ...["-c", `hooks.PostToolUse=[{matcher="*",hooks=[${after}]}]`],
  ];
  const state = [
    ...trust.map((t) => `${JSON.stringify(t.key)}={trusted_hash=${JSON.stringify(t.hash)}}`),
    ...off.map((key) => `${JSON.stringify(key)}={enabled=false}`),
  ];
  if (state.length) args.push("-c", `hooks.state={${state.join(",")}}`);
  return args;
}

/** The command inside Codex's `<shell> -lc '<command>'`, as the model wrote it; anything else as it is. */
export function unwrapShell(command: string): string {
  const m = /^\S+ -l?c '((?:[^']|'\\'')*)'$/.exec(command);
  return m ? m[1]!.replaceAll("'\\''", "'") : command;
}

/** Every file an apply_patch touches (added, updated, deleted, moved to), resolved against the run's folder. */
export function patchFiles(patch: string, cwd: string): string[] {
  const files = [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)];
  return [...new Set(files.map((m) => resolve(cwd, m[1]!.trim())))];
}

const KINDS: Record<string, Kind> = {
  Bash: "command",
  shell: "command",
  exec_command: "command",
  write_stdin: "command",
  apply_patch: "edit",
  view_image: "read",
  web_search: "web",
};

/** A call ion's policy can read: an edit's files as `file_path` and `locations`, a read's file as `file_path`. */
function inputFor(tool: string, input: Record<string, unknown>, cwd: string): Record<string, unknown> {
  if (tool === "apply_patch") {
    const patch = str(input.command) ?? str(input.input) ?? "";
    const files = patchFiles(patch, cwd);
    // A patch ion can't read names no file: never a made-up one (the run's folder would read as inside the
    // worktree and be allowed). An edit that names no file asks.
    return files.length ? { file_path: files[0], locations: files, patch } : { patch };
  }
  const path = str(input.path);
  return KINDS[tool] === "read" && path ? { ...input, file_path: resolve(cwd, path) } : input;
}

/** Codex's PreToolUse payload (`tool_name`, `tool_input`, `cwd`) as one tool call. */
export function codexGateCall(payload: unknown): GateCall | null {
  const p = obj(payload);
  const toolName = str(p?.tool_name);
  const raw = obj(p?.tool_input);
  if (!toolName || !raw) return null;
  const mcp = /^mcp__(.+?)__./.exec(toolName)?.[1];
  const kind: Kind = mcp ? "mcp" : (KINDS[toolName] ?? "other");
  const input = inputFor(toolName, raw, str(p?.cwd) ?? process.cwd());
  const summary = str(input.command) ?? str(input.file_path) ?? str(input.query) ?? toolName;
  return { toolName, kind, summary, input, ...(mcp ? { mcpServer: mcp } : {}) };
}

const COMMANDS = new Set(["Bash", "shell", "exec_command"]);

/** A command as Codex gives it: a string (inside its shell, unwrapped), or argv (`["bash", "-lc", "…"]`). */
function commandOf(input: Record<string, unknown>): string | null {
  const c = input.command ?? input.cmd;
  if (typeof c === "string") return unwrapShell(c);
  if (!Array.isArray(c) || !c.every((x) => typeof x === "string")) return null;
  const argv = c as string[];
  return argv.length === 3 && /^-l?c$/.test(argv[1]!) ? argv[2]! : argv.join(" ");
}

/** A patch's edits, each file by the full path ion's gate read (`locations`); its prompt, which names files only. */
function patchCalls(input: Record<string, unknown>): ClaudeCall[] {
  const locations = Array.isArray(input.locations)
    ? input.locations.filter((l) => typeof l === "string")
    : [];
  const full = (f: string) => (locations as string[]).find((l) => l === f || l.endsWith(`/${f}`)) ?? f;
  const patch = str(input.patch);
  const edits = patch ? claudePatch(patch, full) : [];
  if (edits.length) return edits;
  return (locations as string[]).map((file_path) => ({ tool_name: "Edit", tool_input: { file_path } }));
}

/**
 * A Codex call in Claude Code's names, for a plugin's hook (Plan 24; plugins research, "Hard cases"): a command is
 * Bash (what's typed into a running shell too), a patch Write and Edit (one per file), a web search WebSearch, an image Read; MCP tools are named Claude's way
 * already. Anything else by its kind.
 */
export function codexClaudeCall(call: CheckedCall): ClaudeCall[] {
  const input = ownInput(call);
  const command = COMMANDS.has(call.toolName) ? commandOf(input) : null;
  if (command !== null) return [claudeBash(command)];
  // What's typed into a shell Codex started (unified exec) is a command; an empty write only reads its output.
  const typed = call.toolName === "write_stdin" ? str(input.chars)?.trim() : undefined;
  if (typed) return [claudeBash(typed)];
  if (call.toolName === "apply_patch") {
    const edits = patchCalls(input);
    if (edits.length) return edits;
  }
  if (call.toolName === "web_search") return [{ tool_name: "WebSearch", tool_input: { query: input.query } }];
  if (call.toolName === "view_image" && str(input.file_path))
    return [{ tool_name: "Read", tool_input: { file_path: input.file_path } }];
  return [claudeByKind(call)];
}

/** Codex's after-tool payload (`tool_name`, `tool_input`, `tool_response`, `cwd`) as one call that ran. */
export function codexAfterCall(payload: unknown): AfterCall | null {
  const call = codexGateCall(payload);
  return call ? { ...call, output: resultText(obj(payload)?.tool_response) } : null;
}
