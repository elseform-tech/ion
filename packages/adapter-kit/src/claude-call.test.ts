import { describe, expect, it } from "vitest";
import { claudeByKind, claudeEdit, claudePatch, claudeResponse, ownInput } from "./claude-call.js";

// Plan 24 Task 3 (plugins research, "Hard cases"): a Claude-format plugin's hook only sees a call it can read when it
// comes with Claude's tool names and inputs. hookify loads its bash rules only for `tool_name == "Bash"`.

describe("a call in Claude's names", () => {
  it("reads a patch as the edits Claude would have made, one per file", () => {
    const patch = [
      "*** Begin Patch",
      "*** Add File: notes.txt",
      "+hello",
      "+world",
      "*** Update File: src/a.ts",
      "@@",
      " keep",
      "-old line",
      "+new line",
      "*** Delete File: gone.txt",
      "*** End Patch",
    ].join("\n");
    expect(claudePatch(patch, (f) => `/w/${f}`)).toEqual([
      { tool_name: "Write", tool_input: { file_path: "/w/notes.txt", content: "hello\nworld" } },
      {
        tool_name: "Edit",
        tool_input: { file_path: "/w/src/a.ts", old_string: "keep\nold line", new_string: "keep\nnew line" },
      },
    ]);
    expect(claudePatch("*** Begin Patch\n*** Delete File: x\n*** End Patch")).toEqual([]);
  });

  it("names an edit by what it holds: old and new text is Edit, content alone is Write", () => {
    expect(claudeEdit({ filePath: "a", oldString: "x", newString: "y", replaceAll: true })).toEqual({
      tool_name: "Edit",
      tool_input: { file_path: "a", old_string: "x", new_string: "y", replace_all: true },
    });
    expect(claudeEdit({ path: "b", content: "z" })).toEqual({
      tool_name: "Write",
      tool_input: { file_path: "b", content: "z" },
    });
  });

  it("goes by kind for a name it doesn't know (an ACP prompt), leaving the keys the harness added", () => {
    const prompt = {
      toolName: "execute",
      kind: "command",
      summary: "rm -rf x",
      input: { command: "rm -rf x", locations: [] },
      added: ["locations"],
    };
    expect(claudeByKind(prompt)).toEqual({ tool_name: "Bash", tool_input: { command: "rm -rf x" } });
    const mcp = { toolName: "github__create_issue", kind: "mcp", summary: "", input: { title: "t" } };
    expect(claudeByKind({ ...mcp, mcpServer: "github" })).toEqual({
      tool_name: "mcp__github__create_issue",
      tool_input: { title: "t" },
    });
    expect(claudeByKind({ toolName: "think", kind: "other", summary: "", input: { a: 1 } })).toEqual({
      tool_name: "think",
      tool_input: { a: 1 },
    });
  });

  it("unwraps Grok's {variant, tool_name, tool_input} only when it names the call's own tool", () => {
    const input = { variant: "UseTool", tool_name: "s__t", tool_input: { q: 1 } };
    expect(ownInput({ toolName: "s__t", kind: "mcp", summary: "", input })).toEqual({ q: 1 });
    expect(ownInput({ toolName: "other", kind: "mcp", summary: "", input })).toEqual(input);
  });
});

// Plan 24 Task 5: a PostToolUse hook reads the tool's result as Claude gives it (`tool_response`).
describe("a tool's result in Claude's shape", () => {
  it("is Bash's stdout, a file tool's path, an MCP tool's text blocks, else its output", () => {
    expect(claudeResponse({ tool_name: "Bash", tool_input: { command: "ls" } }, "a\nb")).toEqual({
      stdout: "a\nb",
      stderr: "",
      interrupted: false,
      isImage: false,
    });
    expect(
      claudeResponse({ tool_name: "Write", tool_input: { file_path: "/w/a", content: "x" } }, "ok"),
    ).toEqual({
      filePath: "/w/a",
      success: true,
      output: "ok",
    });
    expect(claudeResponse({ tool_name: "mcp__github__get", tool_input: {} }, "hi")).toEqual([
      { type: "text", text: "hi" },
    ]);
    expect(claudeResponse({ tool_name: "WebSearch", tool_input: { query: "q" } }, "r")).toEqual({
      output: "r",
    });
  });
});
