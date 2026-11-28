import { describe, expect, it, vi } from "vitest";
import { alongside, withLabels } from "./native.js";
import { home, part, repo } from "./test/repos.js";

// Plan 24 Task 2, Review Focus 3 and 4: what an agent already has, or a repo brings, beside a plugin in ion. ion lists
// it (a field the app shows in Task 6); it never turns anything of theirs on, and runs only its own copy.

describe("a plugin beside what agents and repos already have", () => {
  it("a skill the agent already has natively is shown as installed twice", async () => {
    const { plugins } = home();
    await plugins.add(repo().dir);
    const [kit] = alongside(await plugins.list(), {
      skills: [
        { name: "rules", whose: "claude", where: "~/.claude/skills/rules" },
        { name: "other", whose: "codex", where: "~/.codex/skills/other" },
      ],
      // The same plugin installed in Claude Code itself (your own Claude plugin).
      plugins: [
        { agent: "claude-code", name: "kit" },
        { agent: "codex", name: "else" },
      ],
    });
    expect(kit!.twice).toEqual(["claude-code"]);
    expect(part(kit!, "skill:rules").twice).toEqual([{ whose: "claude", where: "~/.claude/skills/rules" }]);
    expect(part(kit!, "skill:rules").repo).toBeUndefined();
    expect(part(kit!, "command:kit").twice).toBeUndefined();
  });

  it("a repo's own .claude/skills is labelled the repo's", async () => {
    const { plugins } = home();
    await plugins.add(repo().dir);
    const [kit] = alongside(await plugins.list(), {
      skills: [{ name: "rules", whose: "claude", where: "~/code/app/.claude/skills/rules", project: "app" }],
      plugins: [],
    });
    expect(part(kit!, "skill:rules").repo).toEqual([
      { project: "app", where: "~/code/app/.claude/skills/rules" },
    ]);
    // Not installed twice, and not one of the plugin's parts: the repo's own.
    expect(part(kit!, "skill:rules").twice).toBeUndefined();
    expect(kit!.twice).toBeUndefined();
    expect(kit!.parts.filter((p) => p.kind === "skill")).toHaveLength(1);
  });

  // Task 2 review, Minor 8: an agent folder ion can't read (or a bad config) failed the whole list. The labels are
  // left out instead.
  it("the list stays when what's beside it can't be read", async () => {
    const { plugins } = home();
    await plugins.add(repo().dir);
    const list = await plugins.list();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await withLabels(list, () => Promise.reject(new Error("EACCES")))).toEqual(list);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/left out/));
    warn.mockRestore();
  });
});
