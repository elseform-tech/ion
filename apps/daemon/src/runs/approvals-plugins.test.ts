import type { ApprovalRequest } from "@ion/adapter-kit";
import { describe, expect, it } from "vitest";
import { createAccess } from "../access/index.js";
import type { EventStore } from "../store/index.js";
import { claudeHookKey } from "../hooks/before.js";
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

// Plan 24 Task 3 live check, 2026-11-28: on opencode one bash call reached ion's gate plugin as `bash` and the ACP
// permission prompt as `execute`; #56's memo keyed them apart, so your hooks ran twice. Keyed on the call in Claude's
// names, they're one call: your hooks run once, never across runs or chats.
describe("your hooks run once for a call its agent names two ways", () => {
  const counted = () => {
    const n = { ran: 0 };
    const count = async () => {
      n.ran++;
      return null;
    };
    const beforeTool = Object.assign(count, { key: claudeHookKey });
    return { n, a: new Approvals(store, access, () => true, { own, beforeTool }) };
  };
  const asked = (a: Approvals, requestId: string) =>
    a.noteStored({ type: "approval.requested", data: { requestId } } as never);
  const prompt = (requestId: string, command: string): ApprovalRequest => ({
    ...{ requestId, toolId: "t1", toolName: "execute", kind: "command", summary: command },
    ...{ input: { command, locations: [] }, added: ["locations"] },
  });

  it("opencode: its plugin's `bash`, then its prompt's `execute`", async () => {
    const { n, a } = counted();
    const r = { ...run("full"), harness: "opencode" };
    const gate = {
      toolName: "bash",
      kind: "command",
      summary: "ls",
      input: { command: "ls", description: "List" },
    };
    expect((await a.gate(r, gate, [wt])).decision).toBe("allow");
    asked(a, "p1");
    expect(
      await a.decide(
        r,
        { ...prompt("p1", "ls"), input: { command: "ls", description: "List", locations: [] } },
        [wt],
      ),
    ).toBe("allow");
    expect(n.ran).toBe(1);
  });

  it("Grok: its hook's `run_terminal_command`, then its prompt's `execute`", async () => {
    const { n, a } = counted();
    const r = { ...run("full"), harness: "grok-build" };
    const gate = {
      toolName: "run_terminal_command",
      kind: "command",
      summary: "ls",
      input: { command: "ls" },
    };
    expect((await a.gate(r, gate, [wt])).decision).toBe("allow");
    asked(a, "p1");
    expect(await a.decide(r, prompt("p1", "ls"), [wt])).toBe("allow");
    expect(n.ran).toBe(1);
  });

  it("never across runs or chats, and another command is another call", async () => {
    const { n, a } = counted();
    const r = { ...run("full"), harness: "opencode" };
    const gate = { toolName: "bash", kind: "command", summary: "ls", input: { command: "ls" } };
    await a.gate(r, gate, [wt]);
    asked(a, "p1");
    await a.decide({ ...r, runId: "r2" }, prompt("p1", "ls"), [wt]);
    asked(a, "p2");
    await a.decide({ ...r, chatId: "c2" }, prompt("p2", "ls"), [wt]);
    asked(a, "p3");
    await a.decide(r, prompt("p3", "pwd"), [wt]);
    expect(n.ran).toBe(4);
  });
});

// Task 3 review, Minor 2: a plugin hook's `ask` was dropped. In Auto you're asked; in Full it's a note on the step.
describe("a plugin hook that asks", () => {
  const said = "guard hook:PreToolUse asks: Push to main?";
  const beforeTool = async () => ({ ask: said });
  it("asks you in Auto, with the hook's words", async () => {
    const reasons: string[] = [];
    const askBlocked = {
      ask: async (_r: unknown, b: { reason: string }) => (reasons.push(b.reason), "deny" as const),
      allowed: () => false,
    };
    const a = new Approvals(store, access, () => true, { own, beforeTool, askBlocked });
    expect((await a.gate(run("auto"), cmd("git push"), [wt])).decision).toBe("deny");
    expect(reasons).toEqual([said]);
  });

  // Scan, 2026-11-28: the hook's ask came before policy, rules and the judge, so a call they'd refuse became a
  // question you might approve. ion's no stands; you're asked only about what would otherwise go ahead.
  it("never turns ion's no into a question", async () => {
    const asked: string[] = [];
    const askBlocked = {
      ask: async (_r: unknown, b: { reason: string }) => (asked.push(b.reason), "allow" as const),
      allowed: () => false,
    };
    const judgeNo = createAccess({ judge: async () => ({ verdict: "deny" as const, reason: "no" }), ...own });
    const a = new Approvals(store, judgeNo, () => true, { own, beforeTool, askBlocked });
    const r = await a.gate(run("auto"), cmd(`cat ${home}/.ssh/id_rsa`), [wt]);
    expect(r.decision).toBe("deny");
    expect(asked).toEqual([]);
  });

  it("is a note on the step in Full", async () => {
    const recorded: unknown[] = [];
    const log = { append: (e: { data: unknown }) => recorded.push(e.data) } as unknown as EventStore;
    const a = new Approvals(log, access, () => true, { own, beforeTool });
    expect((await a.gate(run("full"), cmd("git push"), [wt])).decision).toBe("allow");
    expect(recorded).toEqual([expect.objectContaining({ decision: "allow", note: said })]);
  });
});

// Task 3 review, Minor 4: the memo key was worked out outside the error handling; a translation that threw on crafted
// input (opencode multiedit with `edits: [null]`) escaped the gate instead of counting as a failed check.
describe("a memo key that can't be worked out", () => {
  it("is ion's own key: the gate still answers and your hooks still run", async () => {
    let ran = 0;
    const count = async () => (ran++, null);
    const beforeTool = Object.assign(count, {
      key: () => {
        throw new TypeError("null[k]");
      },
    });
    const a = new Approvals(store, access, () => true, { own, beforeTool });
    expect((await a.gate(run("full"), cmd("ls"), [wt])).decision).toBe("allow");
    expect(ran).toBe(1);
  });
});

// Re-review 2, 2026-11-28: carrying a gate allow to the prompt by the call in Claude's names (a Bash call by its
// command alone) let a different call reuse it: Codex's escalated, unsandboxed retry of an allowed command, or a
// prompt in another folder. Reverted; these guard it. A hook's ask may be asked twice on opencode and Grok.
describe("a gate allow covers only exactly the call that was judged", () => {
  const judged = () => {
    const n = { judged: 0 };
    const judging = createAccess({
      judge: async () => (n.judged++, { verdict: "allow" as const, reason: "fine" }),
      ...own,
    });
    const beforeTool = Object.assign(async () => null, { key: claudeHookKey });
    return { n, a: new Approvals(store, judging, () => true, { own, beforeTool }) };
  };
  const asked = (a: Approvals, requestId: string) =>
    a.noteStored({ type: "approval.requested", data: { requestId } } as never);

  it("judges Codex's escalated retry of an allowed command in full", async () => {
    const { n, a } = judged();
    const r = { ...run("auto"), harness: "codex" };
    const gate = { toolName: "Bash", kind: "command", summary: "curl x", input: { command: "curl x" } };
    expect((await a.gate(r, gate, [wt])).decision).toBe("allow");
    asked(a, "p1");
    const retry: ApprovalRequest = {
      ...{ requestId: "p1", toolId: "t1", toolName: "Bash", kind: "command", summary: "curl x" },
      input: { command: "curl x", cwd: wt, with_escalated_permissions: true, justification: "needs network" },
    };
    expect(await a.decide(r, retry, [wt])).toBe("allow");
    expect(n.judged).toBe(2);
  });

  it("judges an opencode prompt in another folder than the gate's call", async () => {
    const { n, a } = judged();
    const r = { ...run("auto"), harness: "opencode" };
    const gate = {
      toolName: "bash",
      kind: "command",
      summary: "curl x",
      input: { command: "curl x", workdir: wt },
    };
    expect((await a.gate(r, gate, [wt])).decision).toBe("allow");
    asked(a, "p1");
    const prompt: ApprovalRequest = {
      ...{ requestId: "p1", toolId: "t1", toolName: "execute", kind: "command", summary: "curl x" },
      ...{ input: { command: "curl x", workdir: "/elsewhere", locations: [] }, added: ["locations"] },
    };
    expect(await a.decide(r, prompt, [wt])).toBe("allow");
    expect(n.judged).toBe(2);
  });
});

// Task 5 review, Minor 3: ion's after-tool endpoint ran plugins' hooks on any call posted to it. It runs them only for
// a call ion's gate allowed in this run (once each), and at most so many a minute per run.
describe("an after-tool report", () => {
  const ls = { toolName: "Bash", kind: "command", summary: "ls", input: { command: "ls" } };
  it("counts only for a call ion's gate allowed in this run, once", async () => {
    const a = new Approvals(store, access, () => true, { own });
    expect(a.ranAllowed(run("full"), ls)).toBe(false);
    await a.gate(run("full"), ls, [wt]);
    expect(a.ranAllowed({ ...run("full"), runId: "r2" }, ls)).toBe(false);
    expect(a.ranAllowed(run("full"), ls)).toBe(true);
    expect(a.ranAllowed(run("full"), ls)).toBe(false);
    await a.gate(run("full"), cmd("rm /data/ion.db"), [wt]);
    expect(a.ranAllowed(run("full"), cmd("rm /data/ion.db"))).toBe(false);
  });

  it("says a result too big to read once per run", () => {
    const a = new Approvals(store, access, () => true, { own });
    expect([
      a.skippedOnce(run("full")),
      a.skippedOnce(run("full")),
      a.skippedOnce({ ...run("full"), runId: "r2" }),
    ]).toEqual([true, false, true]);
  });

  it("is limited per run", async () => {
    const a = new Approvals(store, access, () => true, { own });
    let ok = 0;
    for (let i = 0; i < 70; i++) {
      await a.gate(run("full"), ls, [wt]);
      if (a.ranAllowed(run("full"), ls)) ok++;
    }
    expect(ok).toBe(60);
  });
});
