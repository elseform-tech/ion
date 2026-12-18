import { appBuilder } from "../tools/plugins/connected.js";
import { loadUserConfig, ownToolsOn } from "@ion/config";
import { takesPluginAgents, takesPluginSkills, takesSkills } from "../adapters/registry.js";
import { readSubagent, type Subagent } from "../subagents/file.js";
import { basename, dirname, join } from "node:path";
import type { Plugins, SkillPart } from "../tools/plugins/index.js";
import { skillHashOf } from "../tools/plugins/parts.js";
import { type FoundSkill, readSkillFolder } from "./find.js";
import type { Skills } from "./index.js";

/** A chat run's skills: made at its start for its agent and project, removed when it ends. */
export type RunSkills = {
  forRun(r: {
    runId: string;
    harness: string;
    projectId: string;
    ionTools?: boolean;
  }): Promise<string | null>;
  /** The agent's own skill folders a chat leaves out: ion's of the same name win (the user, 2026-11-29). */
  leftOut?(r: { harness: string; projectId: string }): Promise<string[]>;
  remove(runId: string): Promise<void>;
};

/**
 * A plugin skill as the run gets it: read from ion's copy as ion reads any skill (no links out, size caps), only when
 * the bytes read are what you turned on (Task 2 review, Minor 3: the part's hash), and named after its plugin
 * ("kit-rules", Minor 1), so it never passes for a skill of yours. Else null, said in the log (Minor 2).
 */
export function copied(p: SkillPart, home: string): FoundSkill | null {
  const s = readSkillFolder(p.folder, home);
  const d = basename(p.folder);
  const copy = dirname(dirname(p.folder));
  const bytes =
    s && [{ rel: "SKILL.md", bytes: s.md }, ...s.files].map((f) => ({ ...f, rel: `skills/${d}/${f.rel}` }));
  if (s && bytes && skillHashOf({ source: join(dirname(copy), "source"), copy }, d, bytes) === p.hash)
    return { ...s, name: `${p.plugin}-${s.name}` };
  console.warn(`skills: ${p.plugin}'s skill ${d} was left out (too big, or not what you turned on)`);
  return null;
}

/** Recheck the consent and bytes on each lookup, including after a part was disabled mid-chat. */
export async function appSkills(plugins: Plugins, harness?: string) {
  if (!harness || !takesPluginSkills(harness)) return [];
  const run = await plugins.forRun(harness, false);
  const user = run.skills.map((p) => copied(p, plugins.dir)).filter((s): s is FoundSkill => s !== null);
  return [...appBuilder.parts, ...user.filter((s) => s.name !== appBuilder.parts[0].name)];
}

/**
 * The plugin skills you turned on for this agent (a chat's run, never an ion's turn). Plugins that can't be read cost
 * only their skills, never yours (Task 2 review, Minor 4).
 */
async function pluginSkills(
  plugins: Plugins | undefined,
  harness: string,
  home: string,
): Promise<{ skills: FoundSkill[]; agents: Subagent[] }> {
  if (!plugins || !takesPluginSkills(harness)) return { skills: [], agents: [] };
  try {
    const run = await plugins.forRun(harness, false);
    const skills = run.skills.map((p) => copied(p, home)).filter((s): s is FoundSkill => s !== null);
    // Subagents on, for an agent that runs them itself (Plan 27); Codex calls them through ion's `subagent` tool.
    const agents = takesPluginAgents(harness)
      ? run.agents.map(readSubagent).filter((a): a is Subagent => a !== null)
      : [];
    return { skills, agents };
  } catch (e) {
    console.warn(`skills: plugin skills couldn't be read: ${(e as Error).name}`);
    return { skills: [], agents: [] };
  }
}

/**
 * Your skills for chat runs, as a plugin folder: the ones on, for an agent ion passes skills to (Claude Code), and the
 * plugin skills you turned on, for every agent that loads them (Plan 24); else none.
 */
export function runSkillsOf(skills: Skills, configFile: string, plugins?: Plugins): RunSkills {
  return {
    async forRun(r) {
      const fromIon = takesSkills(r.harness);
      // "Use ion's tools" off (the user, 2026-11-29): no skill or plugin skill of ion's; an agent's own still come.
      const ion = r.ionTools !== false;
      const none = { skills: [], agents: [] };
      const { skills: extra, agents } = ion ? await pluginSkills(plugins, r.harness, skills.home) : none;
      if (!fromIon && !extra.length && !agents.length) return null;
      const { config } = loadUserConfig(configFile);
      const projectDir = config.projects.find((p) => p.id === r.projectId)?.path ?? null;
      const own = ownToolsOn(config, r.harness);
      const on = ion ? config.tools.skills.on : [];
      return skills.forRun({ runId: r.runId, on, projectDir, own, fromIon, plugins: extra, agents });
    },
    async leftOut(r) {
      const { config } = loadUserConfig(configFile);
      // Its own skills come only with its own tools on: nothing to leave out otherwise.
      if (!ownToolsOn(config, r.harness)) return [];
      const projectDir = config.projects.find((p) => p.id === r.projectId)?.path ?? null;
      return skills.leftOut({ on: config.tools.skills.on, projectDir, agent: r.harness });
    },
    remove: (runId) => skills.remove(runId),
  };
}

/** A run's agent's own skills left out (ion's of the same name win); none when ion can't tell, said in the log. */
export const leftOutFor = (
  skills: RunSkills | undefined,
  l: { projectId: string; h: { adapter: { id: string } } },
): Promise<string[]> =>
  (skills?.leftOut?.({ harness: l.h.adapter.id, projectId: l.projectId }) ?? Promise.resolve([])).catch(
    (e: Error) => {
      console.warn(`skills: which of a run's agent's own skills ion's win over couldn't be read: ${e.name}`);
      return [];
    },
  );

/** A run's skills plugin; one ion can't make is said in the daemon's log and the run goes on without it. */
export const skillsFor = (
  skills: RunSkills | undefined,
  l: { runId: string; projectId: string; h: { adapter: { id: string } }; noIonTools?: true },
) =>
  skills
    ?.forRun({ runId: l.runId, harness: l.h.adapter.id, projectId: l.projectId, ionTools: !l.noIonTools })
    .catch((e: Error) => {
      console.warn(`skills: a run's skills couldn't be given: ${e.name}`);
      return null;
    });
