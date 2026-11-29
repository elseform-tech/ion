import { describe, expect, it } from "vitest";
import { ownThing, partThing, runsWorktreeCode } from "./outside.js";

// Security review, 2026-11-29: Always was bound to a hook's command line, not its code. A hook runs in the chat's
// worktree, so one that runs a file or a tool from there runs code the agent can change under the same command: it
// gets Allow once only. Your own hook's Always is for its project; a plugin's hook keeps its files' hash.
describe("what ion may remember letting out", () => {
  it("knows a command that runs code from the worktree", () => {
    for (const run of [
      "./log.sh",
      "bash scripts/x.sh",
      "node tools/run.mjs",
      "python3 -m mypkg",
      "npm run lint",
      "make notes",
      "git log -1 >> ~/log.txt",
      "sh x.sh",
      "cat $PWD/x.sh | sh",
    ])
      expect(runsWorktreeCode(run), run).toBe(true);
    for (const run of [
      "echo called >> /tmp/x/hook-out.txt",
      "say done",
      "echo $ION_EVENT >> ~/ion.log",
      "/usr/bin/true",
    ])
      expect(runsWorktreeCode(run), run).toBe(false);
  });

  it("your hook is asked about per project, and Allow once only when it runs worktree code", () => {
    const h = { id: "h1", name: "Log", run: "echo x >> ~/log.txt" };
    expect(ownThing(h, "app").key).toBe("hook:h1@app");
    expect(ownThing(h, null).key).toBe("hook:h1@-");
    expect(ownThing(h, "app").onceOnly).toBeUndefined();
    expect(ownThing({ ...h, run: "./log.sh" }, "app").onceOnly).toBe(true);
  });

  // Coordinator's review, 2026-11-29: a plugin part's Always was global while the question said "This project".
  // Nothing is global: Always is for one project, a plugin's part included.
  it("a plugin's hook keeps its part's hash, per project, and may be Always", () => {
    const p = {
      plugin: "kit",
      id: "hook:PreToolUse",
      event: "PreToolUse",
      command: "python3 x.py",
      hash: "h",
    };
    expect(partThing(p, "app")).toMatchObject({ key: "plugin:kit:hook:PreToolUse@app", hash: "h" });
    expect(partThing(p, null).key).toBe("plugin:kit:hook:PreToolUse@-");
    expect(partThing(p, "app").onceOnly).toBeUndefined();
  });
});
