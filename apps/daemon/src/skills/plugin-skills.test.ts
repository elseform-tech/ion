import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { describe, expect, it } from "vitest";
import { home as pluginsHome, put, repo } from "../tools/plugins/test/repos.js";
import { createSkills, type SkillReaders } from "./index.js";
import { runSkillsOf } from "./run.js";

// Plan 24 Task 2: a plugin's skills you turned on load natively in every agent (Claude Code's SDK plugins, Codex's
// extra skill roots, Grok's --plugin-dir, opencode's skills.paths), all from one folder ion makes for the run: ion's
// copy of each skill turned on, never the plugin's hooks, commands or subagents. No network, no model.

const sign = async (t: string) => createHmac("sha256", "k").update(t).digest("hex").slice(0, 32);
const readers: SkillReaders = {
  "claude-code": { fromIon: true, own: [] },
  codex: { fromIon: false, own: ["codex", "shared"] },
  opencode: { fromIon: false, own: ["opencode", "claude", "shared"] },
  "grok-build": { fromIon: false, own: ["grok", "claude", "shared"] },
};
const AGENTS = ["claude-code", "codex", "grok-build", "opencode"];

function setup() {
  const root = mkdtempSync(join(tmpdir(), "ion-plugin-skills-"));
  const home = join(root, "home");
  const project = join(home, "code", "app");
  const dataDir = join(root, "data");
  mkdirSync(project, { recursive: true });
  const configFile = join(root, "config.toml");
  const projects = [{ id: "app", path: project, starred: false }];
  saveUserConfig(configFile, { ...DEFAULT_CONFIG, projects });
  const skills = createSkills({ home, dataDir, sign, readers, env: {} });
  const { plugins } = pluginsHome();
  return { home, project, configFile, skills, plugins, run: runSkillsOf(skills, configFile, plugins) };
}

describe("plugin skills in a run", () => {
  it("each agent's start gets the plugin skills you turned on", async () => {
    const { plugins, run } = setup();
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "skill:rules", true);
    for (const [i, harness] of AGENTS.entries()) {
      const dir = await run.forRun({ runId: `r${i}`, harness, projectId: "app" });
      expect(dir, harness).toMatch(new RegExp(`skills/r${i}$`));
      expect(readFileSync(join(dir!, "skills", "rules", "SKILL.md"), "utf8")).toContain("Write rules.");
    }
    // An agent that loads no skills gets no folder.
    expect(await run.forRun({ runId: "rf", harness: "fake", projectId: "app" })).toBeNull();
  });

  it("a skill that's off isn't given", async () => {
    const { plugins, run } = setup();
    await plugins.add(repo().dir);
    expect(await run.forRun({ runId: "r1", harness: "grok-build", projectId: "app" })).toBeNull();
  });

  it("Grok's --plugin-dir folder has no hooks/", async () => {
    const { plugins, run } = setup();
    await plugins.add(repo().dir);
    for (const id of ["skill:rules", "hook:PreToolUse", "command:kit", "agent:analyzer"])
      await plugins.setPart("kit", id, true);
    const dir = (await run.forRun({ runId: "r1", harness: "grok-build", projectId: "app" }))!;
    // Only a manifest and the skills: no hooks, commands, subagents or servers ion didn't give it.
    expect(readdirSync(dir).sort()).toEqual([".claude-plugin", "skills"]);
    expect(readdirSync(join(dir, "skills"))).toEqual(["rules"]);
    expect(existsSync(join(dir, "hooks"))).toBe(false);
    expect(Object.keys(JSON.parse(readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf8")))).toEqual(
      ["name", "version", "description"],
    );
    // Its allowed-tools are gone too: every call it leads to still asks.
    expect(readFileSync(join(dir, "skills", "rules", "SKILL.md"), "utf8")).not.toContain("allowed-tools");
  });

  // Review Focus 4: a repo's own skill is the repo's. Installing a plugin with a skill of the same name never turns
  // the repo's on, and the run gets ion's copy only.
  it("a repo's own .claude/skills stays the repo's", async () => {
    const { project, plugins, run, skills } = setup();
    put(join(project, ".claude", "skills", "rules", "SKILL.md"), "---\nname: rules\n---\nThe repo's text.");
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "skill:rules", true);
    const dir = (await run.forRun({ runId: "r1", harness: "claude-code", projectId: "app" }))!;
    expect(readdirSync(join(dir, "skills"))).toEqual(["rules"]);
    expect(readFileSync(join(dir, "skills", "rules", "SKILL.md"), "utf8")).not.toContain("repo's text");
    const listed = (await skills.list([], [project])).find((s) => s.project);
    expect(listed).toMatchObject({ name: "rules", project: "app", on: false });
  });
});
