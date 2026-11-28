import type { SkillWhose } from "./tools.js";

/**
 * Plugins installed into ion (Plan 24): a Claude-format plugin folder, copied into ion's home at a pinned commit with a
 * hash, split into parts. Each part has its own switch and one place it runs.
 */

/** What a part is. */
export type PluginPartKind = "mcp" | "skill" | "hook" | "command" | "agent" | "output-style" | "other";

/** What a part's code uses, shown before you turn it on. */
export type PluginUse = "python" | "node" | "network" | "claude-account" | "shell";

/**
 * One part of a plugin. `runsIn`: "ion" (ion's gateway or ion's hook runner, for every agent) or the agents that load
 * it natively (none: it runs nowhere, and `why` says so). `why`: why it's off or where it can't run. `hash`: of its
 * files as they are now; `changed`: they changed since install or since you turned it on, so turning it on again
 * takes this `hash` (what you were shown).
 */
export type PluginPart = {
  id: string;
  kind: PluginPartKind;
  runsIn: string[] | "ion";
  on: boolean;
  uses: PluginUse[];
  hash: string;
  changed?: true;
  why?: string;
  /**
   * A skill of the same name already in an agent's own folders (Review Focus 3): installed twice. ion gives its own
   * copy; the agent's copy is the agent's own.
   */
  twice?: { whose: SkillWhose; where: string }[];
  /** A skill of the same name a project's repo brings (Review Focus 4): the repo's, never this plugin's or on by it. */
  repo?: { project: string; where: string }[];
};

/**
 * A plugin in ion's home. `source`: its git URL; `path`: its folder in that repo; `commit`: the full SHA it's pinned
 * to; `hash`: of its whole folder in ion's home at install; `notes`: what ion left out, one line each.
 */
export type InstalledPlugin = {
  name: string;
  source: string;
  path?: string;
  /** From a folder or file:// (`--local`): its commit was read, but a local repo can be rewritten: not pinned. */
  local?: true;
  commit: string;
  hash: string;
  notes?: string[];
  parts: PluginPart[];
  /** The agents that have a plugin of this name installed themselves (Review Focus 3): installed twice. */
  twice?: string[];
};

/** One plugin a marketplace lists: where it comes from, as `plugins.add` takes it. */
export type CatalogEntry = {
  name: string;
  description?: string;
  source: string;
  path?: string;
  commit?: string;
};

/**
 * A marketplace (`.claude-plugin/marketplace.json`) read at a commit: only a list, nothing is installed. `notes`: each
 * entry left out and why (a pin that isn't a full SHA, a folder outside the repo).
 */
export type PluginCatalog = {
  name: string;
  commit: string;
  plugins: CatalogEntry[];
  notes?: string[];
};

/** The plugin commands, in the contract's order. */
export const PLUGIN_COMMANDS = [
  "plugins.list",
  "plugins.add",
  "plugins.catalog",
  "plugins.setPart",
  "plugins.remove",
] as const;

/** `ion plugins …` (part of Commands). */
export type PluginCommands = {
  /** Each installed plugin and its parts; a part whose files changed is off, and says so. */
  "plugins.list": { args: Record<string, never>; result: InstalledPlugin[] };
  /** Installs from a git URL at a commit (none: the default branch's, pinned now); `path`: its folder in the repo. */
  "plugins.add": {
    args: { source: string; commit?: string; path?: string; local?: boolean };
    result: InstalledPlugin;
  };
  /** A marketplace's plugins, read at a commit; nothing is installed. */
  "plugins.catalog": {
    args: { source: string; commit?: string; local?: boolean };
    result: PluginCatalog;
  };
  /**
   * Turns one part on or off. A part that follows a moving version needs `confirm`; a changed one, the `hash` it was
   * listed with (it changed again since: refused).
   */
  "plugins.setPart": {
    args: { name: string; part: string; on: boolean; confirm?: boolean; hash?: string };
    result: InstalledPlugin;
  };
  "plugins.remove": { args: { name: string }; result: { ok: true } };
};
