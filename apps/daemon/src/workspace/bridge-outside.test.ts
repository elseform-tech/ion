import { describe, expect, it } from "vitest";
import { stepsOf } from "./bridge-outside.js";

// Background security review, 2026-11-29: a project's own server got Always keyed on its command line, and an agent
// could then change the script it runs under the same hash. Like a hook that runs worktree code, a server that runs
// from the project's folder (`cwd`) or the chat's worktree (`${ION_WORKTREE}`) is let out once at a time, never Always.
const spec = (o: Partial<Parameters<typeof stepsOf>[0]> = {}) => ({
  name: "s",
  transport: "stdio" as const,
  command: "node",
  args: ["/Users/me/tools/server.js"],
  env: {},
  ...o,
});

describe("which servers can be allowed Always", () => {
  it("your own server outside the project, or a pinned package: Always may be offered", () => {
    expect(stepsOf(spec()).loose.onceOnly).toBeUndefined();
    expect(
      stepsOf(spec({ command: "npx", args: ["-y", "@playwright/mcp@0.0.86"] })).loose.onceOnly,
    ).toBeUndefined();
  });

  it("an unpinned package, a repo's own server (its project folder) or one from the chat's worktree: once only", () => {
    expect(stepsOf(spec({ command: "npx", args: ["-y", "some-mcp"] })).loose.onceOnly).toBe(true);
    expect(stepsOf(spec({ args: ["./server.js"], cwd: "/Users/me/code/app" })).loose.onceOnly).toBe(true);
    expect(stepsOf(spec({ args: ["/data/worktrees/c1/server.js"], worktreeCode: true })).loose.onceOnly).toBe(
      true,
    );
    expect(stepsOf(spec({ cwd: "/Users/me/code/app" })).none.onceOnly).toBe(true);
  });
});
