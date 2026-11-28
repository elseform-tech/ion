import { describe, expect, it } from "vitest";
import { claudeCalls, getHarness } from "../adapters/registry.js";
import { payloadOf } from "./compat.js";

// Plan 24 Task 3 (plugins research, "Hard cases": "Translation belongs in each adapter, next to the gate's own mapping,
// with golden tests"): what a plugin's PreToolUse hook gets for a shell command, a file edit and an MCP call, from each
// agent's own hook payload. hookify picks its rules by `tool_name == "Bash"` and Edit/Write/MultiEdit.

const run = { runId: "run-1", chatId: "chat-1", cwd: "/w", agent: "", access: "auto" as const };

/** Each agent's hook payloads as its gate gets them (shapes seen live; see each adapter's gate tests). */
const PAYLOADS: Record<string, unknown[]> = {
  "claude-code": [
    { tool_name: "Bash", tool_input: { command: "rm -rf ./tmpdir", description: "Remove tmpdir" } },
    { tool_name: "Edit", tool_input: { file_path: "/w/a.ts", old_string: "one", new_string: "two" } },
    { tool_name: "mcp__github__create_issue", tool_input: { title: "Bug" } },
  ],
  codex: [
    { tool_name: "Bash", tool_input: { command: "rm -rf ./tmpdir" }, cwd: "/w" },
    {
      tool_name: "apply_patch",
      tool_input: { command: "*** Begin Patch\n*** Update File: a.ts\n@@\n-one\n+two\n*** End Patch" },
      cwd: "/w",
    },
    { tool_name: "mcp__github__create_issue", tool_input: { title: "Bug" }, cwd: "/w" },
  ],
  "grok-build": [
    {
      toolName: "run_terminal_command",
      toolInput: { command: "rm -rf ./tmpdir" },
      toolInputTruncated: false,
    },
    {
      toolName: "search_replace",
      toolInput: { file_path: "/w/a.ts", old_string: "one", new_string: "two" },
      toolInputTruncated: false,
    },
    { toolName: "github__create_issue", toolInput: { title: "Bug" }, toolInputTruncated: false },
  ],
  opencode: [
    { tool: "bash", args: { command: "rm -rf ./tmpdir", description: "Remove tmpdir" } },
    { tool: "edit", args: { filePath: "/w/a.ts", oldString: "one", newString: "two" } },
    { tool: "github_create_issue", args: { title: "Bug" } },
  ],
};

describe("a plugin's PreToolUse payload on each agent (golden)", () => {
  for (const [agent, payloads] of Object.entries(PAYLOADS))
    it(agent, async () => {
      const adapter = getHarness(agent)!.adapter;
      const got = payloads.flatMap((p) => {
        const call = adapter.gateCall!(p)!;
        return claudeCalls(agent, call, { servers: ["github"], at: "gate" }).map((c) =>
          payloadOf(c, { ...run, agent }),
        );
      });
      expect(got.map((p) => p.tool_name)).toEqual(["Bash", "Edit", "mcp__github__create_issue"]);
      await expect(`${JSON.stringify(got, null, 2)}\n`).toMatchFileSnapshot(
        `golden/pretooluse-${agent}.json`,
      );
    });

  it("a call at ion's gateway is the server's tool, Claude's way, whatever the agent", () => {
    const call = {
      toolName: "create_issue",
      kind: "mcp",
      summary: "",
      input: { title: "Bug" },
      mcpServer: "github",
    };
    expect(claudeCalls("opencode", call, { servers: [], at: "gateway" })).toEqual([
      { tool_name: "mcp__github__create_issue", tool_input: { title: "Bug" } },
    ]);
  });
});
