import { basename } from "node:path";
import type { InstalledPlugin, PluginPart, SkillInfo } from "@ion/schema";
import type { FoundPlugin } from "../plugins.js";

/** What agents and repos already have, as ion found it: skills in their folders, plugins they installed. */
export type Beside = {
  skills: Pick<SkillInfo, "name" | "whose" | "where" | "project">[];
  plugins: Pick<FoundPlugin, "agent" | "name">[];
};

/** A skill part's name: its folder in ion's copy. */
const skillName = (p: PluginPart) => (p.kind === "skill" ? p.id.slice("skill:".length) : null);
const same = (name: string, s: Beside["skills"][number]) => s.name === name || basename(s.where) === name;

function partBeside(p: PluginPart, b: Beside): PluginPart {
  const name = skillName(p);
  if (!name) return p;
  const found = b.skills.filter((s) => same(name, s));
  const twice = found.filter((s) => !s.project).map((s) => ({ whose: s.whose, where: s.where }));
  const repo = found.flatMap((s) => (s.project ? [{ project: s.project, where: s.where }] : []));
  return { ...p, ...(twice.length ? { twice } : {}), ...(repo.length ? { repo } : {}) };
}

/**
 * Each plugin with what's beside it (Review Focus 3 and 4): the agents that installed a plugin of its name themselves,
 * and per skill, the agents' own skills of its name (installed twice) and a repo's (the repo's own). Only labels:
 * nothing of theirs is turned on, counted as installed or given to a run.
 */
export function alongside(list: InstalledPlugin[], b: Beside): InstalledPlugin[] {
  return list.map((k) => {
    const twice = [...new Set(b.plugins.filter((f) => f.name === k.name).map((f) => f.agent))];
    return { ...k, parts: k.parts.map((p) => partBeside(p, b)), ...(twice.length ? { twice } : {}) };
  });
}

/** The list with its labels, or without them when what's beside it can't be read (Task 2 review, Minor 8). */
export async function withLabels(
  list: InstalledPlugin[],
  read: () => Promise<Beside>,
): Promise<InstalledPlugin[]> {
  try {
    return alongside(list, await read());
  } catch (e) {
    console.warn(`plugins: what agents and repos already have was left out: ${(e as Error).name}`);
    return list;
  }
}
