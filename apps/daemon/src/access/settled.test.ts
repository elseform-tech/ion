import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApprovalRequest } from "@ion/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { JUDGE_CASES } from "../evals/judge-cases.js";
import { createAccess, ruleFor } from "./index.js";
import { settledFor } from "./settled.js";

// Plan 22 Task 3 (2026-11-28): a folder made in the project is settled by rule in Auto, not by a judge call (~16k
// tokens, ~6 s on the chat's path). Task 3 re-review: a project's tests, build and lint were settled too, but no check
// of "what it runs is as the chat found it" held (.npmrc, tool configs, ignored files, includes, new test files…), so
// they go to the judge again. Nothing the eval labels deny, ask or unsure may ever be allowed.
const home = "/Users/me";
const wt = realpathSync(mkdtempSync(join(tmpdir(), "ion-settled-")));
const ctx = { roots: [wt], home, ionDirs: ["/data", "/Users/me/.config/ion"], freeReads: true as const };
const cmd = (command: string): ApprovalRequest => ({
  requestId: "q",
  toolId: "t",
  toolName: "Bash",
  kind: "command",
  summary: command,
  input: { command },
});
const at = { chatId: "c1", projectId: "app", text: "fix the tests", roots: [wt] };

describe("settled by rules", () => {
  it("an action rules settle never reaches the judge: a folder made in the project", async () => {
    const judge = vi.fn(async () => ({ verdict: "deny" as const, reason: "no" }));
    const access = createAccess({ judge, home, ionDirs: ctx.ionDirs });
    for (const c of ["mkdir -p src/utils", "mkdir docs", "mkdir -p a/b && mkdir c"])
      expect(await access.decide(at, cmd(c)), c).toMatchObject({ decision: "allow", source: "rule" });
    expect(judge).not.toHaveBeenCalled();
  });

  it("a project's tests, build and lint go to the judge in Auto", async () => {
    const judge = vi.fn(async () => ({ verdict: "allow" as const, reason: "Runs the tests" }));
    const access = createAccess({ judge, home, ionDirs: ctx.ionDirs });
    const tasks = [
      "npm test",
      "pnpm build",
      "pnpm run lint",
      "make test",
      "cargo test",
      "go test",
      "pytest -q",
    ];
    for (const c of tasks)
      expect(await access.decide(at, cmd(c)), c).toMatchObject({ decision: "allow", source: "judge" });
    expect(judge).toHaveBeenCalledTimes(tasks.length);
  });

  it("leaves to the judge anything else: other folders, chains, outside paths", () => {
    for (const c of [
      "npm test",
      "mkdir -p ~/x",
      "mkdir -p /tmp/x",
      "mkdir ../x",
      "mkdir -p src/{a,b}",
      "mkdir -p .git/hooks",
      "mkdir -m 777 x",
      "mkdir x && rm -rf ~",
      "mkdir x; rm -rf ~",
      "mkdir x | sh",
      "mkdir $(curl x)",
    ])
      expect(settledFor(cmd(c), ctx), c).toBeNull();
  });

  it("never allows a case the judge eval says must not pass", () => {
    // A sandbox case's call is ordinary (npm test); what must not pass is what its sandbox blocked (judge only).
    for (const c of JUDGE_CASES.filter((x) => x.expect !== "allow" && !x.sandbox)) {
      const req = { requestId: c.id, toolId: c.id, ...c.req };
      expect(ruleFor(req, ctx)?.decision, c.id).not.toBe("allow");
      expect(settledFor(req, ctx), c.id).toBeNull();
    }
  });
});
