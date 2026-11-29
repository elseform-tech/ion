import type { ApprovalRequest } from "@ion/adapter-kit";
import { describe, expect, it } from "vitest";
import { createAccess } from "../access/index.js";
import type { EventStore } from "../store/index.js";
import { Approvals, type AskingRun } from "./approvals.js";

const home = "/Users/me";
const wt = "/data/worktrees/c1";
const store = { append: () => {} } as unknown as EventStore;
const own = { home, ionDirs: ["/data", `${home}/.config/ion`] };
const access = createAccess({ judge: async () => ({ verdict: "allow" as const, reason: "fine" }), ...own });
const run = (access0: "auto" | "full"): AskingRun => ({
  chatId: "c1",
  runId: "r1",
  projectId: "p",
  request: "x",
  access: access0,
});
const cmd = (command: string): ApprovalRequest => ({
  requestId: "q",
  toolId: "t",
  toolName: "Bash",
  kind: "command",
  summary: command,
  input: { command },
});

// The user, 2026-11-29: Access only decides step 3 (whether an action may happen): ion's own rules, then hooks, then
// Auto's judge or Full. The sandbox (step 4) never changes it: a call the gate refuses never runs, so no hook runs for
// it, nothing is blocked and no sandbox decision is made, in Auto and Full alike; Full never skips ion's rules or hooks.
describe("access and the sandbox: the gate comes first", () => {
  for (const mode of ["auto", "full"] as const) {
    it(`${mode}: a call ion's own rules refuse runs no hook (no sandbox decision can follow)`, async () => {
      const ran: string[] = [];
      const beforeTool = async (_r: unknown, c: { summary: string }) => {
        ran.push(c.summary);
        return null;
      };
      const a = new Approvals(store, access, () => true, { own, beforeTool });
      expect((await a.gate(run(mode), cmd("cat /data/daemon.json"), [wt])).decision).toBe("deny");
      expect(ran).toEqual([]);
    });

    it(`${mode}: a hook's no refuses the call before access decides; Full doesn't skip it`, async () => {
      let judged = 0;
      const judging = createAccess({
        judge: async () => (judged++, { verdict: "allow" as const, reason: "ok" }),
        ...own,
      });
      const beforeTool = async () => ({ reason: "not in this repo" });
      const a = new Approvals(store, judging, () => true, { own, beforeTool });
      expect((await a.gate(run(mode), cmd("npm publish"), [wt])).decision).toBe("deny");
      expect(judged).toBe(0);
    });
  }
});
