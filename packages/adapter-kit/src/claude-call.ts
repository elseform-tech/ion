import type { GateCall } from "./types.js";

/**
 * A tool call as Claude Code names it, for a Claude-format plugin's hook (Plan 24; plugins research, "Hard cases":
 * hookify picks its rules by `tool_name == "Bash"`, and reads `command`, `file_path`, `content`, `new_string`). Each
 * adapter translates its own calls next to its gate's mapping; what can't be translated keeps its own name and input.
 */
export type ClaudeCall = { tool_name: string; tool_input: Record<string, unknown> };

/** A call as ion checks it: the gate's, a permission prompt's (with the keys its harness added), or the gateway's. */
export type CheckedCall = GateCall & { added?: string[] };

type Obj = Record<string, unknown>;
const str = (x: unknown) => (typeof x === "string" ? x : undefined);
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);

/** Only the keys that have a value. */
const some = (o: Obj): Obj => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** The first of these keys that holds a string. */
export const pick = (input: Obj, keys: string[]): string | undefined =>
  keys.map((k) => str(input[k])).find((v) => v !== undefined);

/**
 * The tool's own input: without the keys its harness added at a permission prompt (ACP's `locations`), and out of
 * Grok's `{variant, tool_name, tool_input}` wrap when it names this call's own tool.
 */
export function ownInput(call: CheckedCall): Obj {
  const added = new Set(call.added ?? []);
  const input = Object.fromEntries(Object.entries(call.input).filter(([k]) => !added.has(k)));
  const keys = Object.keys(input);
  const wrapped = keys.every((k) => ["variant", "tool_name", "tool_input"].includes(k));
  return wrapped && input.tool_name === call.toolName && isObj(input.tool_input) ? input.tool_input : input;
}

/** An MCP tool, Claude's way: `mcp__<server>__<tool>`. */
export const claudeMcp = (server: string, tool: string, input: Obj): ClaudeCall => ({
  tool_name: `mcp__${server}__${tool}`,
  tool_input: input,
});

const FILE = ["file_path", "filePath", "path", "target_file", "file"];
const OLD = ["old_string", "oldString", "old_str", "old_text", "search"];
const NEW = ["new_string", "newString", "new_str", "new_text", "replace"];
const CONTENT = ["content", "contents", "text"];

export const claudeBash = (command: string, input: Obj = {}): ClaudeCall => ({
  tool_name: "Bash",
  tool_input: some({ command, description: str(input.description), timeout: input.timeout }),
});

/** A file edit: an old and new text is Edit; content alone is Write. */
export function claudeEdit(input: Obj): ClaudeCall {
  const file_path = pick(input, FILE);
  const old_string = pick(input, OLD);
  const content = pick(input, CONTENT);
  if (old_string === undefined && content !== undefined)
    return { tool_name: "Write", tool_input: some({ file_path, content }) };
  const replace_all = input.replace_all ?? input.replaceAll;
  const tool_input = some({ file_path, old_string, new_string: pick(input, NEW), replace_all });
  return { tool_name: "Edit", tool_input };
}

export const claudeRead = (input: Obj): ClaudeCall => ({
  tool_name: "Read",
  tool_input: some({ file_path: pick(input, FILE), offset: input.offset, limit: input.limit }),
});

/** One file a patch touches, as Claude would have edited it: an added file is Write, an update Edit. */
type PatchFile = { file: string; added: boolean; old: string[]; new: string[] };

function patchFiles(patch: string): PatchFile[] {
  const files: PatchFile[] = [];
  let cur: PatchFile | null = null;
  for (const line of patch.split("\n")) {
    const head = /^\*\*\* (Add|Update) File: (.+)$/.exec(line);
    if (head) {
      cur = { file: head[2]!.trim(), added: head[1] === "Add", old: [], new: [] };
      files.push(cur);
    }
    // A deleted file, or the patch's end: nothing after belongs to the file before.
    else if (/^\*\*\* (Delete File|Begin Patch|End Patch)/.test(line)) cur = null;
    else if (cur && !line.startsWith("***")) addLine(cur, line);
  }
  return files;
}

function addLine(f: PatchFile, line: string): void {
  const text = line.slice(1);
  if (line.startsWith("+")) f.new.push(text);
  else if (line.startsWith("-")) f.old.push(text);
  else if (line.startsWith(" ")) {
    f.old.push(text);
    f.new.push(text);
  }
}

/**
 * A patch (Codex's `apply_patch`, opencode's `patch`) as the edits Claude would have made, one per file: an added file
 * is Write with its content, an update is Edit with the lines it removes and adds (context on both sides). A file
 * only deleted or moved has no Claude edit and isn't listed; a patch with none of either is left as it is.
 */
export function claudePatch(patch: string, resolve: (f: string) => string = (f) => f): ClaudeCall[] {
  return patchFiles(patch).map((f) =>
    f.added
      ? { tool_name: "Write", tool_input: { file_path: resolve(f.file), content: f.new.join("\n") } }
      : {
          tool_name: "Edit",
          tool_input: {
            file_path: resolve(f.file),
            old_string: f.old.join("\n"),
            new_string: f.new.join("\n"),
          },
        },
  );
}

/**
 * A call by its kind, for a name the agent's table doesn't know (an ACP permission prompt names only the kind:
 * "execute", "edit", "read"): a command is Bash, an edit Edit or Write, a read Read; else as it is.
 */
export function claudeByKind(call: CheckedCall): ClaudeCall {
  const input = ownInput(call);
  const command = str(input.command);
  if (call.kind === "command" && command !== undefined) return claudeBash(command, input);
  if (call.kind === "edit" && pick(input, FILE)) return claudeEdit(input);
  if (call.kind === "read" && pick(input, FILE)) return claudeRead(input);
  if (call.kind === "mcp" && call.mcpServer) {
    const tool = call.toolName.replace(new RegExp(`^(mcp__)?${escape(call.mcpServer)}__?`), "");
    return claudeMcp(call.mcpServer, tool, input);
  }
  return { tool_name: call.toolName, tool_input: input };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "Read", "NotebookEdit"]);

/**
 * A tool's result as Claude Code gives a PostToolUse hook (`tool_response`; Plan 24 Task 5), from what the agent said
 * the tool returned: Bash's stdout, a file tool's path, an MCP tool's text blocks, anything else as `output`.
 */
export function claudeResponse(call: ClaudeCall, output: string): unknown {
  if (call.tool_name === "Bash") return { stdout: output, stderr: "", interrupted: false, isImage: false };
  if (FILE_TOOLS.has(call.tool_name)) return { filePath: call.tool_input.file_path, success: true, output };
  if (call.tool_name.startsWith("mcp__")) return [{ type: "text", text: output }];
  return { output };
}

/** A tool's result as text, whatever shape the agent gave it (a string, MCP content blocks, JSON). */
export function resultText(r: unknown): string {
  if (typeof r === "string") return r;
  if (Array.isArray(r))
    return r.map((b) => (isObj(b) && typeof b.text === "string" ? b.text : JSON.stringify(b))).join("\n");
  if (isObj(r)) {
    const text = pick(r, ["output", "stdout", "text", "content", "result", "aggregated_output"]);
    if (text !== undefined) return text;
  }
  return r === undefined || r === null ? "" : JSON.stringify(r);
}
