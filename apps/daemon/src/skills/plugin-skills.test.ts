import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pickSource } from "../api/tools-picks.js";
import { memorySecrets } from "../secrets/index.js";
import { createTools } from "../tools/index.js";
import type { Plugins } from "../tools/plugins/index.js";
import { home as pluginsHome, kit, put, repo } from "../tools/plugins/test/repos.js";
import { createSkills, type SkillReaders } from "./index.js";
import { chatPicks, resolvePicks } from "./picks.js";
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

afterEach(() => vi.restoreAllMocks());

describe("plugin skills in a run", () => {
  it("each agent's start gets the plugin skills you turned on", async () => {
    const { plugins, run } = setup();
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "skill:rules", true);
    for (const [i, harness] of AGENTS.entries()) {
      const dir = await run.forRun({ runId: `r${i}`, harness, projectId: "app" });
      expect(dir, harness).toMatch(new RegExp(`skills/r${i}$`));
      expect(readFileSync(join(dir!, "skills", "kit-rules", "SKILL.md"), "utf8")).toContain("Write rules.");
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
    // Only a manifest, the skills and (Plan 27) the subagents on: no hooks, commands or servers ion didn't give it.
    expect(readdirSync(dir).sort()).toEqual([".claude-plugin", "agents", "skills"]);
    expect(readdirSync(join(dir, "skills"))).toEqual(["kit-rules"]);
    expect(existsSync(join(dir, "hooks"))).toBe(false);
    expect(Object.keys(JSON.parse(readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf8")))).toEqual(
      ["name", "version", "description"],
    );
    // Its allowed-tools are gone too: every call it leads to still asks.
    expect(readFileSync(join(dir, "skills", "kit-rules", "SKILL.md"), "utf8")).not.toContain("allowed-tools");
  });

  // Review Focus 4: a repo's own skill is the repo's. Installing a plugin with a skill of the same name never turns
  // the repo's on, and the run gets ion's copy only.
  it("a repo's own .claude/skills stays the repo's", async () => {
    const { project, plugins, run, skills } = setup();
    put(join(project, ".claude", "skills", "rules", "SKILL.md"), "---\nname: rules\n---\nThe repo's text.");
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "skill:rules", true);
    const dir = (await run.forRun({ runId: "r1", harness: "claude-code", projectId: "app" }))!;
    expect(readdirSync(join(dir, "skills"))).toEqual(["kit-rules"]);
    expect(readFileSync(join(dir, "skills", "kit-rules", "SKILL.md"), "utf8")).not.toContain("repo's text");
    const listed = (await skills.list([], [project])).find((s) => s.project);
    expect(listed).toMatchObject({ name: "rules", project: "app", on: false });
  });

  // Task 2 review, Minor 1: a plugin skill named like one of yours became "rules-2", and nothing said whose it was.
  // It's named after its plugin: "kit-rules" beside your "rules".
  it("a plugin skill named like yours is named after its plugin", async () => {
    const { home, plugins, run, skills, configFile } = setup();
    put(
      join(home, ".claude", "skills", "rules", "SKILL.md"),
      "---\nname: rules\ndescription: Mine\n---\nMy rules.",
    );
    const on = await skills.turn([], (await skills.list([], []))[0]!.id, true, { projects: [] });
    saveUserConfig(configFile, {
      ...DEFAULT_CONFIG,
      projects: [{ id: "app", path: join(home, "code", "app"), starred: false }],
      tools: { ...DEFAULT_CONFIG.tools, skills: { on } },
    });
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "skill:rules", true);
    const dir = (await run.forRun({ runId: "r1", harness: "claude-code", projectId: "app" }))!;
    expect(readdirSync(join(dir, "skills")).sort()).toEqual(["kit-rules", "rules"]);
    expect(readFileSync(join(dir, "skills", "rules", "SKILL.md"), "utf8")).toContain("My rules.");
    expect(readFileSync(join(dir, "skills", "kit-rules", "SKILL.md"), "utf8")).toContain("name: kit-rules");
  });

  // Task 2 review, Minor 2: a skill turned on but over ion's caps was dropped without a word.
  it("a turned-on skill too big to give is left out, and the log says so", async () => {
    const { plugins, run } = setup();
    const src = repo(".", (root) => {
      kit(root);
      for (let i = 0; i < 101; i++) put(join(root, "skills", "rules", "refs", `r${i}.md`), "x");
    });
    await plugins.add(src.dir);
    await plugins.setPart("kit", "skill:rules", true);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await run.forRun({ runId: "r1", harness: "grok-build", projectId: "app" })).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/kit's skill rules was left out/));
  });

  // Task 2 review, Minor 3: what's copied for the run must be what was checked. Bytes that don't match the part's hash
  // (here: a hash that isn't theirs, as if the files changed between the check and the copy) are refused, and logged.
  it("a skill whose copy doesn't match its part's hash isn't given", async () => {
    const { plugins, skills, configFile } = setup();
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "skill:rules", true);
    const real = await plugins.forRun("codex", false);
    const other = {
      forRun: async () => ({ ...real, skills: real.skills.map((p) => ({ ...p, hash: "0".repeat(64) })) }),
    } as unknown as Plugins;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const run = runSkillsOf(skills, configFile, other);
    expect(await run.forRun({ runId: "r1", harness: "codex", projectId: "app" })).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/kit's skill rules was left out/));
  });

  // Coordinator, 2026-11-28: a skill holding a .gitkeep was refused: the run's copy skips dotfiles, the part's hash
  // counted them. A skill's hash covers exactly what a run gets, so an untouched one loads, still without its dotfiles.
  it("a skill with a dotfile loads, without the dotfile", async () => {
    const { plugins, run } = setup();
    const src = repo(".", (root) => {
      kit(root);
      put(join(root, "skills", "rules", ".gitkeep"), "");
      put(join(root, "skills", "rules", "refs", ".gitkeep"), "");
      put(join(root, "skills", "rules", "refs", "more.md"), "More.");
    });
    await plugins.add(src.dir);
    await plugins.setPart("kit", "skill:rules", true);
    const dir = (await run.forRun({ runId: "r1", harness: "codex", projectId: "app" }))!;
    expect(readdirSync(join(dir, "skills", "kit-rules")).sort()).toEqual(["SKILL.md", "refs"]);
    expect(readdirSync(join(dir, "skills", "kit-rules", "refs"))).toEqual(["more.md"]);
  });

  // Task 2 review, missing test: a part whose files changed after you turned it on is off, end to end.
  it("a skill changed after you turned it on doesn't reach the run", async () => {
    const { plugins, run } = setup();
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "skill:rules", true);
    put(join(plugins.dir, "kit", "copy", "skills", "rules", "SKILL.md"), "---\nname: rules\n---\nChanged.");
    expect(await run.forRun({ runId: "r1", harness: "opencode", projectId: "app" })).toBeNull();
  });

  // Task 2 review, Minor 4: plugins that can't be read cost a Claude run your own skills too. Now only plugin skills
  // are left out.
  it("plugins that can't be read leave your own skills in place", async () => {
    const { home, skills, configFile } = setup();
    put(
      join(home, ".claude", "skills", "pdf", "SKILL.md"),
      "---\nname: pdf\ndescription: PDFs\n---\nRead PDFs.",
    );
    const on = await skills.turn([], (await skills.list([], []))[0]!.id, true, { projects: [] });
    saveUserConfig(configFile, { ...DEFAULT_CONFIG, tools: { ...DEFAULT_CONFIG.tools, skills: { on } } });
    const broken = { forRun: () => Promise.reject(new Error("plugins.json")) } as unknown as Plugins;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const dir = await runSkillsOf(skills, configFile, broken).forRun({
      runId: "r1",
      harness: "claude-code",
      projectId: "app",
    });
    expect(readdirSync(join(dir!, "skills"))).toEqual(["pdf"]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/plugin skills couldn't be read/));
  });
});

// Plan 27: a plugin's subagent you turned on reaches each agent its own way: Claude Code, Grok and opencode from the
// run's plugin folder (`agents/`), read-only and on the worker's model; Codex through ion's `subagent` tool, not here.
describe("plugin subagents in a run", () => {
  it("each agent that runs subagents itself gets the ones on, in its run's plugin folder", async () => {
    const { plugins, run } = setup();
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "agent:analyzer", true);
    for (const [i, harness] of ["claude-code", "grok-build", "opencode"].entries()) {
      const dir = await run.forRun({ runId: `a${i}`, harness, projectId: "app" });
      const md = readFileSync(join(dir!, "agents", "kit-analyzer.md"), "utf8");
      expect(md, harness).toContain("name: kit-analyzer\n");
      expect(md).toContain("tools: Read, Grep, Glob\n");
      expect(md).toContain("Look.");
    }
    // Codex has no subagents of its own: no folder for it (it calls them through ion).
    expect(await run.forRun({ runId: "ac", harness: "codex", projectId: "app" })).toBeNull();
  });

  it("a subagent that's off isn't given", async () => {
    const { plugins, run } = setup();
    await plugins.add(repo().dir);
    expect(await run.forRun({ runId: "a1", harness: "opencode", projectId: "app" })).toBeNull();
    await plugins.setPart("kit", "skill:rules", true);
    const dir = await run.forRun({ runId: "a2", harness: "opencode", projectId: "app" });
    expect(existsSync(join(dir!, "agents"))).toBe(false);
  });
});

describe("installed plugin commands in worker chats", () => {
  it.each([
    ["claude-code", true],
    ["grok-build", true],
    ["opencode", false],
    ["codex", false],
  ] as const)("%s does not get the command in its run folder or prompt picks", async (harness, native) => {
    const { configFile, plugins, project, run, skills } = setup();
    const command = "command:kit";
    await plugins.add(repo().dir);
    await plugins.setPart("kit", command, true);
    await plugins.setPart("kit", "skill:rules", true);

    // The enabled command is reported as native for Claude Code and Grok, even though no loader consumes it.
    const parts = await plugins.forRun(harness, false);
    expect(parts.native.some((part) => part.id === command)).toBe(native);

    const dir = await run.forRun({ runId: "command-probe", harness, projectId: "app" });
    expect(dir).not.toBeNull();
    expect(readFileSync(join(dir!, "skills", "kit-rules", "SKILL.md"), "utf8")).toContain("Write rules.");
    expect(existsSync(join(dir!, "commands"))).toBe(false);

    const tools = createTools({ configFile, secrets: memorySecrets() });
    const picks = await pickSource({ configFile, skills, tools }, harness, [project]);
    expect(chatPicks(harness, picks).skills.filter((pick) => pick.kind === "command")).toEqual([]);
    expect(resolvePicks(harness, picks, { skills: ["kit:kit"] }).skills).toEqual([]);
  });
});
