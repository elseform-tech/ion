import { loadUserConfig, ownToolsOn } from "@ion/config";
import { takesPluginSkills, takesSkills } from "../adapters/registry.js";
import type { Plugins } from "../tools/plugins/index.js";
import { type FoundSkill, readSkillFolder } from "./find.js";
import type { Skills } from "./index.js";

/** A chat run's skills: made at its start for its agent and project, removed when it ends. */
export type RunSkills = {
  forRun(r: { runId: string; harness: string; projectId: string }): Promise<string | null>;
  remove(runId: string): Promise<void>;
};

/**
 * The plugin skills you turned on for this agent (a chat's run, never an ion's turn), each read from ion's copy as ion
 * reads any skill (no links out, size caps); one that can't be read is left out.
 */
async function pluginSkills(
  plugins: Plugins | undefined,
  harness: string,
  home: string,
): Promise<FoundSkill[]> {
  if (!plugins || !takesPluginSkills(harness)) return [];
  const { skillRoots } = await plugins.forRun(harness, false);
  return skillRoots.map((dir) => readSkillFolder(dir, home)).filter((s): s is FoundSkill => s !== null);
}

/**
 * Your skills for chat runs, as a plugin folder: the ones on, for an agent ion passes skills to (Claude Code), and the
 * plugin skills you turned on, for every agent that loads them (Plan 24); else none.
 */
export function runSkillsOf(skills: Skills, configFile: string, plugins?: Plugins): RunSkills {
  return {
    async forRun(r) {
      const fromIon = takesSkills(r.harness);
      const extra = await pluginSkills(plugins, r.harness, skills.home);
      if (!fromIon && !extra.length) return null;
      const { config } = loadUserConfig(configFile);
      const projectDir = config.projects.find((p) => p.id === r.projectId)?.path ?? null;
      const own = ownToolsOn(config, r.harness);
      const on = config.tools.skills.on;
      return skills.forRun({ runId: r.runId, on, projectDir, own, fromIon, plugins: extra });
    },
    remove: (runId) => skills.remove(runId),
  };
}

/** A run's skills plugin; one ion can't make is said in the daemon's log and the run goes on without it. */
export const skillsFor = (
  skills: RunSkills | undefined,
  l: { runId: string; projectId: string; h: { adapter: { id: string } } },
) =>
  skills?.forRun({ runId: l.runId, harness: l.h.adapter.id, projectId: l.projectId }).catch((e: Error) => {
    console.warn(`skills: a run's skills couldn't be given: ${e.name}`);
    return null;
  });
