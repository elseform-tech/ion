import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Subagent, Subagents } from "../subagents/index.js";
import type { RunScope } from "./grants.js";
import { guard, ok } from "./result.js";

/** How much of each subagent's description the tool's own description carries. */
const SAID = 600;

/**
 * The tool's description: what it does, then each subagent on with what its plugin says about when to use it (its
 * description is the plugin's; the worker decides when, as with a subagent of its own).
 */
export const subagentToolText = (subs: Subagent[]): string =>
  [
    "Runs one of the plugins' subagents on a task and returns its answer. It reads the chat's folder only, on your " +
      "agent and model, and changes nothing: you make the changes. Give it what to look at (the files you changed). " +
      "Use your own subagents first when your agent has them. Subagents:",
    ...subs.map((s) => `- ${s.name}: ${s.description.slice(0, SAID)}`),
  ].join("\n");

/**
 * ion's `subagent` tool for a chat's run (Plan 27 Task 3), only when a subagent is on for its agent: `subs` is that
 * list, read when the request came. Never on an ion's turn, never on a subagent's own run (it gets no key).
 */
export function registerSubagentTool(
  server: McpServer,
  scope: RunScope,
  d: { subagents: Subagents; subs: Subagent[] },
): void {
  if (!d.subs.length) return;
  server.registerTool(
    "subagent",
    {
      description: subagentToolText(d.subs),
      inputSchema: {
        name: z.enum(d.subs.map((s) => s.name) as [string, ...string[]]),
        task: z.string().min(1).max(20_000),
      },
    },
    guard(async ({ name, task }: { name: string; task: string }) =>
      ok(await d.subagents.run(scope, name, task)),
    ),
  );
}
