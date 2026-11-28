import type { ApprovalRequest } from "@ion/adapter-kit";
import { describe, expect, it } from "vitest";
import { createAccess } from "../access/index.js";
import type { EventStore } from "../store/index.js";
import { Approvals, type AskingRun } from "./approvals.js";

const home = "/Users/me";
const wt = "/data/worktrees/c1";
const store = { append: () => {} } as unknown as EventStore;
const judge = async () => ({ verdict: "allow" as const, reason: "fine" });
const own = { home, ionDirs: ["/data", `${home}/.config/ion`] };
const access = createAccess({ judge, ...own });
const run = (a: "auto" | "full"): AskingRun => ({
  chatId: "c1",
  runId: "r1",
  projectId: "p",
  request: "x",
  access: a,
});
const cmd = (command: string): ApprovalRequest => ({
  ...{ requestId: "q", toolId: "t", toolName: "Bash", kind: "command", summary: command },
  input: { command },
});
const write = (file_path: string): ApprovalRequest => ({
  ...cmd("x"),
  kind: "edit",
  toolName: "Write",
  input: { file_path, content: "{}" },
});

// Plan 24 Task 3: plugins' PreToolUse hooks sit with yours, after ion's own files and your never. A hook can refuse
// but never allow past ion's rules; a hook cut at its time lets the call go on, and the step says so.
describe("plugins' hooks in the gate's order", () => {
  it("a hook can't allow past ion's own files rule or your never: it isn't even asked", async () => {
    const asked: string[] = [];
    const beforeTool = async (_r: unknown, c: { summary: string }) => {
      asked.push(c.summary);
      return null;
    };
    const askBlocked = {
      ask: async () => "deny" as const,
      allowed: () => false,
      never: (_r: unknown, key: string) => (key.includes("curl") ? "curl" : null),
    };
    const a = new Approvals(store, access, () => true, { own, beforeTool, askBlocked });
    expect((await a.gate(run("full"), write("/data/ion.db"), [wt])).decision).toBe("deny");
    expect((await a.gate(run("full"), cmd("curl x"), [wt])).decision).toBe("deny");
    expect(asked).toEqual([]);
  });

  it("is told where the call is checked (its agent's hook, its prompt, ion's gateway)", async () => {
    const at: unknown[] = [];
    const beforeTool = async (_r: unknown, _c: unknown, where?: unknown) => {
      at.push(where);
      return null;
    };
    const a = new Approvals(store, access, () => true, { own, beforeTool });
    await a.gate(run("full"), cmd("ls"), [wt]);
    const mcp = { toolName: "get", kind: "mcp", summary: "fs: get", input: { p: 1 }, mcpServer: "fs" };
    await a.gateway({ ...run("full"), viaIon: ["fs"] }, mcp, [wt]);
    expect(at).toEqual(["gate", "gateway"]);
  });

  it("a hook cut at its time lets the call go on, and the step says so", async () => {
    const recorded: { type: string; data: unknown }[] = [];
    const log = { append: (e: { type: string; data: unknown }) => recorded.push(e) } as unknown as EventStore;
    const note = "kit hook:PreToolUse was stopped after 60 s";
    const a = new Approvals(log, access, () => true, {
      own,
      beforeTool: async () => ({ failed: true, note }),
    });
    expect(await a.gate(run("full"), cmd("ls"), [wt])).toEqual({ decision: "allow" });
    expect(recorded.map((e) => e.data)).toEqual([
      { requestId: expect.any(String), decision: "allow", by: "full", summary: "ls", note },
    ]);
  });
});
