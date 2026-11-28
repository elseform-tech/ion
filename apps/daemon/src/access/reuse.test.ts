import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApprovalRequest } from "@ion/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { configVersion, createAccess } from "./index.js";

// Plan 22 Task 3 (2026-11-28), Review Focus 2: the judge's answer is reused only for the exact action in the same chat
// under the same rules; never across chats, nor after you change a rule.
const home = "/Users/me";
const roots = ["/data/worktrees/c1"];
const ionDirs = ["/data"];
const cmd = (command: string): ApprovalRequest => ({
  requestId: "q",
  toolId: "t",
  toolName: "Bash",
  kind: "command",
  summary: command,
  input: { command },
});
const at = { chatId: "c1", projectId: "app", text: "add lodash", roots };

describe("the judge's answer, reused", () => {
  it("the same action in the same chat is judged once, also when asked twice at once", async () => {
    let done: (v: { verdict: "allow"; reason: string }) => void = () => {};
    const judge = vi.fn(() => new Promise<{ verdict: "allow"; reason: string }>((r) => (done = r)));
    const access = createAccess({ judge, home, ionDirs });
    // A harness's hook and its permission prompt for one call arrive together.
    const both = [access.decide(at, cmd("npm install lodash")), access.decide(at, cmd("npm install lodash"))];
    await vi.waitFor(() => expect(judge).toHaveBeenCalled());
    done({ verdict: "allow", reason: "Asked for" });
    expect(await Promise.all(both)).toEqual([
      { decision: "allow", reason: "Asked for", source: "judge" },
      { decision: "allow", reason: "Asked for", source: "judge" },
    ]);
    await access.decide(at, cmd("npm install lodash"));
    expect(judge).toHaveBeenCalledTimes(1);
  });

  // Task 3 review, 2026-11-28 (M4): a shared judge call that failed (stopped, crashed) failed every caller with it.
  it("a shared judge call that fails is ion couldn't decide for each caller, and is asked again next time", async () => {
    const judge = vi.fn(async () => {
      throw new Error("stopped");
    });
    const access = createAccess({ judge, home, ionDirs });
    const both = await Promise.all([
      access.decide(at, cmd("npm install lodash")),
      access.decide(at, cmd("npm install lodash")),
    ]);
    for (const v of both) expect(v).toMatchObject({ decision: "deny", source: "judge", undecided: true });
    await access.decide(at, cmd("npm install lodash"));
    expect(judge).toHaveBeenCalledTimes(2);
  });

  it("a reused answer never crosses chats or a rules change", async () => {
    const judge = vi.fn(async () => ({ verdict: "allow" as const, reason: "Asked for" }));
    let version = "1";
    const access = createAccess({ judge, home, ionDirs, rulesVersion: () => version });
    await access.decide(at, cmd("npm install lodash"));
    // Another chat (another worktree, maybe another project) with the same text and action.
    await access.decide({ ...at, chatId: "c2" }, cmd("npm install lodash"));
    await access.decide({ ...at, chatId: "c3", projectId: "web" }, cmd("npm install lodash"));
    expect(judge).toHaveBeenCalledTimes(3);
    // You changed a rule: judged again, in the same chat too.
    version = "2";
    await access.decide(at, cmd("npm install lodash"));
    expect(judge).toHaveBeenCalledTimes(4);
    await access.decide(at, cmd("npm install lodash"));
    expect(judge).toHaveBeenCalledTimes(4);
  });

  it("an answer still being judged isn't shared once the judge couldn't decide", async () => {
    const judge = vi.fn(async () => ({
      verdict: "deny" as const,
      reason: "ion couldn't decide",
      decided: false as const,
    }));
    const access = createAccess({ judge, home, ionDirs });
    await Promise.all([
      access.decide(at, cmd("npm install lodash")),
      access.decide(at, cmd("npm install lodash")),
    ]);
    await access.decide(at, cmd("npm install lodash"));
    expect(judge).toHaveBeenCalledTimes(2);
  });
});

describe("the version of your rules", () => {
  it("changes when your config file changes, and is empty without one", () => {
    const dir = mkdtempSync(join(tmpdir(), "ion-rules-"));
    const file = join(dir, "config.toml");
    expect(configVersion(file)).toBe("");
    writeFileSync(file, "[access]\n");
    utimesSync(file, 1000, 1000);
    const first = configVersion(file);
    writeFileSync(file, '[access]\njudge = "grok-build"\n');
    utimesSync(file, 2000, 2000);
    expect(configVersion(file)).not.toBe(first);
  });
});
