import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxed, sandboxKind } from "@ion/adapter-kit";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { describe, expect, it } from "vitest";
import { createSkills } from "../skills/index.js";
import { runSkillsOf } from "../skills/run.js";
import { createPlugins } from "../tools/plugins/index.js";
import { pluginsDirOf } from "../tools/plugins/paths.js";
import { repo } from "../tools/plugins/test/repos.js";
import { runSandbox } from "./sandbox.js";

// Plan 24 Task 2 (coordinator's ruling, 2026-11-28): a run's agent reads exactly the plugin skills turned on for it,
// never writes them, and reads nothing else of ion's plugins folder (no hooks, no source, no skill that's off). Under
// the real Seatbelt profile a run gets; it runs wherever sandbox-exec works and is skipped only where it doesn't.
const sign = async (t: string) => createHash("sha256").update(`k:${t}`).digest("hex").slice(0, 32);
const inBox = (sb: ReturnType<typeof runSandbox>, cmd: string, ...args: string[]) => {
  const r = sandboxed(sb, cmd, args);
  return spawnSync(r.command, r.args, { encoding: "utf8" });
};

describe.skipIf(sandboxKind() !== "seatbelt")("plugin skills under Seatbelt", () => {
  for (const shared of [false, true])
    it(`a Grok run reads its plugin skills, writes none, and nothing else of plugins/${shared ? " (projects in ion's home)" : ""}`, async () => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "ion-skills-sb-")));
      const configFile = join(root, "config", "config.toml");
      const dataDir = join(root, "data");
      const project = shared ? join(root, "config", "projects", "app") : join(root, "home", "code", "app");
      mkdirSync(project, { recursive: true });
      mkdirSync(dataDir, { recursive: true });
      saveUserConfig(configFile, {
        ...DEFAULT_CONFIG,
        projects: [{ id: "app", path: project, starred: false }],
      });
      const plugins = createPlugins({ dir: pluginsDirOf(configFile), sign });
      await plugins.add(repo().dir, undefined, { local: true });
      await plugins.setPart("kit", "skill:rules", true);
      const skills = createSkills({ home: join(root, "home"), dataDir, sign, readers: {}, env: {} });
      const pluginDir = await runSkillsOf(skills, configFile, plugins).forRun({
        runId: "r1",
        harness: "grok-build",
        projectId: "app",
      });
      expect(pluginDir).toBeTruthy();
      const sb = runSandbox("seatbelt", {
        dataDir,
        configFile,
        cwd: project,
        pluginDir: pluginDir!,
        harness: "grok-build",
      });

      const md = join(pluginDir!, "skills", "kit-rules", "SKILL.md");
      const read = inBox(sb, "/bin/cat", md);
      expect(read.status).toBe(0);
      expect(read.stdout).toContain("Write rules.");
      const planted = join(pluginDir!, "skills", "kit-rules", "planted.md");
      expect(inBox(sb, "/usr/bin/touch", planted).status).not.toBe(0);
      expect(existsSync(planted)).toBe(false);

      const kit = join(pluginsDirOf(configFile), "kit");
      for (const at of [
        join(kit, "copy", "skills", "rules", "SKILL.md"),
        join(kit, "source", "hooks", "hooks.json"),
        join(kit, "source", "commands", "kit.md"),
        join(pluginsDirOf(configFile), "plugins.json"),
      ])
        expect(inBox(sb, "/bin/cat", at).status, at).not.toBe(0);
    });
});
