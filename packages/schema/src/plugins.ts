import type { OutsideLevel, SkillWhose } from "./tools.js";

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
  temporary?: true;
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
  /** A hook's event (Claude's name) and matcher. */
  event?: string;
  matcher?: string;
  hookEffect?: string;
  /** A server: what it runs, or its host. */
  line?: string;
  /** The `${NAME}`s a server needs. */
  keys?: string[];
  /**
   * A server's: the id its keys and sign-in are kept under (`tools.setKey`, `tools.signIn`, `tools.signOut`), what it
   * still needs before a chat can use it, and the keys not given yet.
   */
  connection?: string;
  setup?: string;
  needs?: "key" | "sign in" | "sign in again";
  missing?: string[];
  /**
   * Its size in each prompt, in tokens, by agent: only the agents that load it (Plan 22 Task 5). Shown, never used to
   * turn anything off.
   */
  tokens?: Record<string, number>;
  /** On, installed over 30 days ago and not used in a chat for 30 days: shown, never turned off for you. */
  stale?: true;
  /** The agents it can't fully run on (an after-tool hook on an agent without one). */
  partial?: string[];
  /**
   * A hook whose rules may read the conversation (Claude's transcript): those rules fire on Claude Code only, the rest
   * on every agent (the user, 2026-11-29: a muted note, not "can't fully run").
   */
  conversation?: true;
  /** A hook that refuses the call when it fails (`plugins.setFailClosed`). */
  failClosed?: true;
  /**
   * You let it out of ion's sandbox (Always, when ion asked after the sandbox blocked it; the user, 2026-11-29), as its
   * files are now: taken back with `tools.keepInSandbox` and its key, `plugin:<plugin>:<part>`.
   */
  outside?: OutsideLevel;
};

/** What an update changes in one part: changed, new or removed, and anything it newly uses. */
export type PartChange = {
  id: string;
  kind: PluginPartKind;
  change: "changed" | "new" | "removed";
  runsIn: string[] | "ion";
  newUses?: PluginUse[];
  line?: string;
  tokens?: Record<string, number>;
};

/** A newer commit of a plugin's source, found by ion's quiet check: what it changes, part by part. */
export type PluginUpdate = { commit: string; checkedAt: string; parts: PartChange[] };

/** A part's files as they are now against the commit you installed (or what ion can say), and what it newly uses. */
export type PartReview = {
  hash: string;
  files: { path: string; diff: string }[];
  newUses: PluginUse[];
  /** Why there's no diff to show (the commit can't be fetched again). */
  note?: string;
  /** Nothing could be compared: turning it on is turning it on unseen (Plan 24 Task 6 review, 2026-11-29). */
  unseen?: true;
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
  /** A newer commit with changes, found by ion's quiet check; nothing changes until you update. */
  update?: PluginUpdate;
};

/** One plugin a marketplace lists: where it comes from, as `plugins.add` takes it. */
export type CatalogEntry = {
  name: string;
  description?: string;
  source: string;
  path?: string;
  commit?: string;
  category?: string;
  keywords?: string[];
  /** Its parts by kind, when its folder is in the catalog's repo. */
  counts?: Partial<Record<PluginPartKind, number>>;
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

/** A catalog you added: where it's from, as read last. */
export type SavedCatalog = PluginCatalog & { source: string };

/** A well-known public catalog ion suggests: nothing is added until you click. ion doesn't vet them. */
export type SuggestedCatalog = { name: string; source: string; description: string };

/** The plugin commands, in the contract's order. */
export const PLUGIN_COMMANDS = [
  "plugins.list",
  "plugins.add",
  "plugins.catalog",
  "plugins.setPart",
  "plugins.guide",
  "plugins.actions",
  "plugins.github",
  "plugins.setEnabled",
  "plugins.remove",
  "plugins.setFailClosed",
  "plugins.review",
  "plugins.checkUpdates",
  "plugins.update",
  "plugins.catalogs",
  "plugins.addCatalog",
  "plugins.removeCatalog",
  "plugins.useInAll",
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
  "plugins.actions": { args: { name: string; part?: string }; result: string[] };
  "plugins.guide": {
    args: { name: string };
    result: { id: string; name: string; description: string; body: string }[];
  };
  "plugins.github": {
    args: { action: "begin" | "poll" | "cancel" | "switch" | "identity"; id?: string };
    result: {
      state: "unavailable" | "pending" | "cancelled" | "connected";
      url?: string;
      wait?: number;
      id?: string;
    };
  };
  "plugins.setEnabled": { args: { name: string; enabled: boolean }; result: { ok: true } };
  "plugins.remove": { args: { name: string }; result: { ok: true } };
  /** A hook part refuses the call when it fails, or not (the default). */
  "plugins.setFailClosed": { args: { name: string; part: string; on: boolean }; result: InstalledPlugin };
  /** A changed part: its files against the commit you installed, and what it newly uses. */
  "plugins.review": { args: { name: string; part: string }; result: PartReview };
  /** Looks for a newer commit of each plugin's source now (ion also looks on quiet nights). */
  "plugins.checkUpdates": { args: Record<string, never>; result: InstalledPlugin[] };
  /** Moves a plugin to the newer commit found: unchanged parts stay as they were, changed and new ones start off. */
  "plugins.update": { args: { name: string }; result: InstalledPlugin };
  /** The catalogs you added, and a few well-known ones ion suggests. */
  "plugins.catalogs": {
    args: Record<string, never>;
    result: { added: SavedCatalog[]; suggested: SuggestedCatalog[] };
  };
  /** Adds a catalog by URL (read again: newer commit). */
  "plugins.addCatalog": { args: { source: string; local?: boolean }; result: SavedCatalog };
  "plugins.removeCatalog": { args: { source: string }; result: { ok: true } };
  /** Installs ion's copy of an agent's own plugin (all parts off); the agent's own stays as it is. */
  "plugins.useInAll": { args: { agent: string; name: string }; result: InstalledPlugin };
};
