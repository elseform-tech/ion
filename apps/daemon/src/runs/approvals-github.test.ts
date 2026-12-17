import { GITHUB_MCP } from "@ion/schema";
import { describe, expect, it, vi } from "vitest";
import { createAccess } from "../access/index.js";
import type { EventStore } from "../store/index.js";
import { Approvals, type BeforeTool } from "./approvals.js";

const wt = "/data/worktrees/c";
function approvals(beforeTool?: BeforeTool) {
  const own = { home: "/home/demo", ionDirs: ["/data/ion"] };
  const judge = vi.fn(async () => ({ verdict: "deny" as const, reason: "no" }));
  const store = { append: vi.fn() } as unknown as EventStore;
  const a = new Approvals(store, createAccess({ ...own, judge }), () => true, {
    own,
    ...(beforeTool ? { beforeTool } : {}),
  });
  return { judge, a };
}

// User, Dec 17: a read-only count timed out while Auto asked another model to judge it.
describe("the built-in GitHub account read", () => {
  const up = {
    url: GITHUB_MCP,
    headers: async () => ({}),
    builtinGithub: true as const,
    githubLogin: "orchard-demo",
  };
  const r = {
    chatId: "c",
    runId: "r",
    projectId: "p",
    access: "auto" as const,
    request: "How many GitHub repositories do I own?",
    viaIon: ["github"],
    upstreams: new Map([["github", up]]),
  };
  const me = { toolName: "get_me", mcpServer: "github", kind: "mcp", summary: "github", input: {} };
  const search = { ...me, toolName: "search_repositories", input: { query: "user:orchard-demo" } };

  it("recognizes the hook, permission prompt and gateway without asking a second model", async () => {
    const { judge, a } = approvals();
    const toolName = "github__search_repositories";
    expect(
      (
        await a.gate(
          r,
          { ...search, toolName, kind: "other", input: { tool_name: toolName, tool_input: search.input } },
          [wt],
        )
      ).decision,
    ).toBe("allow");
    a.noteStored({ type: "approval.requested", data: { requestId: "q" } } as never);
    expect(
      await a.decide(
        r,
        {
          ...me,
          toolName: "github_get_me",
          requestId: "q",
          toolId: "t",
          input: { locations: [] },
          added: ["locations"],
        },
        [wt],
      ),
    ).toBe("allow");
    for (const c of [me, search, me, search]) expect((await a.gateway(r, c, [wt])).decision).toBe("allow");
    expect(judge).toHaveBeenCalledTimes(0);
  });

  it("allows explicit follow-ups and identity reads without extending the search permission", async () => {
    const { judge, a } = approvals();
    const follow = {
      ...r,
      request: "Now count my own GitHub repositories. Just the number. Don't delegate.",
    };
    expect((await a.gateway(follow, search, [wt])).decision).toBe("allow");
    expect((await a.gateway({ ...r, request: "What is my GitHub username?" }, me, [wt])).decision).toBe(
      "allow",
    );
    expect(judge).not.toHaveBeenCalled();
  });

  it("keeps agent-written briefs and failed hooks under review", async () => {
    const worker = { ...r, prompt: r.request };
    const { a, judge } = approvals();
    expect((await a.gateway(worker, me, [wt])).decision).toBe("deny");
    expect(judge).toHaveBeenCalledOnce();
    const failed = approvals(async () => ({ failed: true }));
    expect((await failed.a.gateway(r, me, [wt])).decision).toBe("deny");
    expect(failed.judge).toHaveBeenCalledOnce();
    const denied = approvals(async () => ({ reason: "Blocked by hook" }));
    expect(await denied.a.gateway(r, me, [wt])).toEqual({ decision: "deny", reason: "Blocked by hook" });
    expect(denied.judge).not.toHaveBeenCalled();
  });

  it("leaves untrusted servers, unrelated requests and extra arguments to Auto", async () => {
    for (const [request, c] of [
      ["Don't count my GitHub repos", me],
      ["How many GitHub repositories do I own? Don't look it up.", me],
      ["What is my GitHub username?", search],
      [r.request, { ...search, input: { query: "user:another" } }],
      [r.request, { ...search, input: { ...search.input, extra: "x" } }],
      [r.request, { ...me, input: { extra: "x" } }],
      [r.request, { ...me, toolName: "delete_repository" }],
    ] as const) {
      const { judge, a } = approvals();
      expect((await a.gateway({ ...r, request }, c, [wt])).decision).toBe("deny");
      expect(judge).toHaveBeenCalledTimes(1);
    }
    const { judge, a } = approvals();
    for (const server of [
      { url: GITHUB_MCP, headers: up.headers },
      { ...up, url: "https://example.test/mcp" },
      { url: GITHUB_MCP, headers: up.headers, builtinGithub: true as const },
    ]) {
      const upstreams = new Map([["github", server]]);
      expect((await a.gateway({ ...r, upstreams }, search, [wt])).decision).toBe("deny");
    }
    expect(judge).toHaveBeenCalled();
  });
});
