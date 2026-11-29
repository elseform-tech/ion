import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * "Use in all agents" (Plan 24 Task 6): ion installs its own copy of a plugin an agent has, from the catalog that agent
 * got it from, all parts off; the agent's own stays as it is (nothing of the agent's is read beyond its plugin list, or
 * written). Only read here: where the plugin's catalog is.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const read = (file: string): Obj => {
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return isObj(v) ? v : {};
  } catch {
    return {};
  }
};

/** A catalog's git URL as Claude Code keeps it (`{ source: "github", repo }` or `{ source: "git", url }`). */
function urlOf(s: unknown): string | null {
  if (!isObj(s)) return null;
  if (s.source === "github" && typeof s.repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(s.repo))
    return `https://github.com/${s.repo}.git`;
  if ((s.source === "git" || s.source === "url") && typeof s.url === "string" && /^https:\/\//.test(s.url))
    return s.url;
  return null;
}

/**
 * The catalog a plugin an agent installed came from, as ion can install from it: Claude Code's `name@catalog` in its
 * installed list and that catalog in its known list. Null: ion can't tell (another agent, or a local catalog).
 */
export function ownCatalogOf(home: string, agent: string, name: string): string | null {
  if (agent !== "claude-code") return null;
  const root = join(home, ".claude", "plugins");
  const installed = read(join(root, "installed_plugins.json")).plugins;
  if (!isObj(installed)) return null;
  const id = Object.keys(installed).find((k) => k.split("@")[0] === name);
  const market = id?.split("@")[1];
  if (!market) return null;
  const known = read(join(root, "known_marketplaces.json"))[market];
  return isObj(known) ? urlOf(known.source) : null;
}
