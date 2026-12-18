import { saveGithubExpiry, preset, stageApp, type Draft } from "./connected.js";
import { existsSync, rmSync, statSync } from "node:fs";
import { copied } from "../../skills/run.js";
import { join } from "node:path";
import { type SandboxKind, sandboxKind } from "@ion/adapter-kit";
import type { InstalledPlugin, PartReview, PluginCatalog, PluginPart, SavedCatalog } from "@ion/schema";
import { agentIdsWithoutAfter, agentsWithoutAfter } from "../../adapters/registry.js";
import { AskFirst, UserError } from "../../api/errors.js";
import type { Sign } from "../../secrets/consent-key.js";
import type { Net } from "../../secrets/oauth-net.js";
import { latestVersion } from "../registry.js";
import { fetchSandbox } from "../../runs/sandbox.js";
import { add } from "./add.js";
import { readCatalog } from "./catalog.js";
import { catalogsOf, sameSource } from "./catalogs.js";
import { factsOf, installedAtOf } from "./facts.js";
import { pluginsDirOf } from "./paths.js";
import { type Fetch, fetched, gitFetch, type SandboxFor } from "./install.js";
import { readParts } from "./parts.js";
import { reviewPart } from "./review.js";
import {
  approval,
  type Kept,
  type KeptPlugin,
  keptOf,
  type Latest,
  movingWhy,
  type Now,
  type Placed,
  partsNow,
  shown,
  type Shelf,
  shelfOf,
} from "./shelf.js";
import { hashTree, statTree } from "./tree.js";
import { applyUpdate, checkOne, type Updates, updatesOf } from "./updates.js";

export type { AgentPart, Latest, McpPart, SkillPart } from "./shelf.js";
export type { SandboxFor } from "./install.js";
import type { McpPart, RunPlugins } from "./shelf.js";

/**
 * Plugins in ion's home (Plan 24 Task 1): installed from a pinned git source, split into parts, each off until you turn
 * it on. A part is on while its files are what you turned on (shelf.ts): a changed file turns it off, with the reason,
 * until you turn it on again.
 */
export type Plugins = {
  dir: string;
  setEnabled(name: string, enabled: boolean): void;
  githubExpiry(expires: number | undefined, login?: string): void;
  guide(name: string): Promise<{ id: string; name: string; description: string; body: string }[]>;
  preview(): NonNullable<import("@ion/schema").ToolsInfo["previewApps"]>;
  list(): Promise<InstalledPlugin[]>;
  draft(d: Draft): Promise<InstalledPlugin>;
  /** `local`: a folder or file:// source, which you asked for (`--local`); it isn't pinned. */
  add(source: string, commit?: string, o?: { path?: string; local?: boolean }): Promise<InstalledPlugin>;
  catalog(source: string, commit?: string, o?: { local?: boolean }): Promise<PluginCatalog>;
  setPart(
    name: string,
    partId: string,
    on: boolean,
    o?: { confirm?: boolean; hash?: string },
  ): Promise<InstalledPlugin>;
  remove(name: string): Promise<void>;
  /** Sets a hook part to refuse the call when it fails, or not (the default). */
  setFailClosed(name: string, partId: string, on: boolean): Promise<InstalledPlugin>;
  /** A changed part's files against the commit you installed, and what it newly uses (Task 6). */
  review(name: string, partId: string): Promise<PartReview>;
  /** Looks for a newer commit of each plugin now; what each would change is kept until you update. */
  checkUpdates(): Promise<InstalledPlugin[]>;
  /** Moves a plugin to the newer commit found; unchanged parts stay as they were, the rest start off. */
  update(name: string): Promise<InstalledPlugin>;
  /** The catalogs you added (Discover): read and kept by URL, removed by URL. */
  catalogs: {
    list(): SavedCatalog[];
    add(source: string, o?: { local?: boolean }): Promise<SavedCatalog>;
    remove(source: string): void;
  };
  /**
   * A cheap stamp of what a run's hook parts come from: plugins.json (written by ion, or as it is on disk) and the
   * files of each plugin with a hook part on. When it changes, `forRun` checks them again (re-review, 2026-11-28).
   */
  hookStamp(): string;
  /** Whether any hook part ion runs is turned on (its record, not checked: `forRun` checks it). */
  hooksOn(): boolean;
  /** What a run gets: on ion's own turns, no hooks, no skills and nothing native (Global Constraints). */
  forRun(agent: string, ionTurn: boolean): Promise<RunPlugins>;
  /** Every plugin's MCP servers, on or off: for their keys and sign-in, and a chat's run (only those on). */
  servers(): Promise<McpPart[]>;
};

/**
 * Where hooks run here: this computer's sandbox, and the agents (their names) with no after-tool hook of their own for
 * ion (Plan 24 Task 5).
 */
export type Place = () => { sandbox: SandboxKind; afterless: string[]; afterlessIds?: string[] };

type Opts = {
  rejected?: () => void;
  dir: string;
  sign: Sign;
  latest?: Latest;
  fetch?: Fetch;
  sandboxFor?: SandboxFor;
  place?: Place;
  /** When a chat last used a name ("Not used lately", Task 6); absent: never marked. */
  lastUsed?: (name: string) => string | null;
};

/** This computer's sandbox, and the agents ion knows that have no after-tool hook for it. */
const herePlace: Place = () => ({
  sandbox: sandboxKind(),
  afterless: agentsWithoutAfter(),
  afterlessIds: agentIdsWithoutAfter(),
});

/**
 * A hook part ion runs, as it runs here: an after-tool hook is "not on" an agent without its own after-tool hook for
 * ion; with no sandbox here, a hook runs in the project's folder, not the chat's worktree (#58).
 */
function placed(withEvent: PluginPart & { event?: string }, place: ReturnType<Place>): PluginPart {
  const { event, ...p } = withEvent;
  if (p.kind !== "hook" || p.runsIn !== "ion") return p;
  const whys = [
    ...(p.why ? [p.why] : []),
    ...(event === "PostToolUse" && place.afterless.length ? [`not on ${place.afterless.join(", ")}`] : []),
    ...(place.sandbox === "none" ? ["runs in the project's folder: this computer has no sandbox"] : []),
  ];
  return whys.length ? { ...p, why: whys.join("; ") } : p;
}

/** Where a list is read from: the shelf, and what the screen shows besides (Task 6). */
type Here = Shelf & { lastUsed?: (name: string) => string | null; updates: Updates };

/** A part as the list shows it: where it runs here, the screen's facts, your fail-closed setting. */
function partView(p: Now, k: KeptPlugin, at: { place: ReturnType<Place>; installedAt?: string; s: Here }) {
  const facts = factsOf(p, {
    ...(at.installedAt ? { installedAt: at.installedAt } : {}),
    ...(at.s.lastUsed ? { lastUsed: at.s.lastUsed } : {}),
    afterless: at.place.afterlessIds ?? [],
  });
  const closed = p.kind === "hook" && k.failClosed?.includes(p.id) ? { failClosed: true as const } : {};
  return { ...placed({ ...shown(p), ...eventOf(p) }, at.place), ...facts, ...closed };
}

const view = async (s: Here, k: KeptPlugin): Promise<InstalledPlugin> => {
  const place = (s.place ?? herePlace)();
  const installedAt = installedAtOf(k.at, s.folderOf(k.name));
  const update = s.updates.get(k.name);
  return {
    ...{
      name: k.name,
      source: k.source,
      ...(k.path ? { path: k.path } : {}),
      ...(k.local ? { local: true as const } : {}),
      commit: k.commit,
      hash: k.hash,
    },
    ...(k.notes.length ? { notes: k.notes } : {}),
    parts: (await partsNow(s, k)).map((p) =>
      partView(p, k, { place, s, ...(installedAt ? { installedAt } : {}) }),
    ),
    ...(update && update.commit !== k.commit ? { update } : {}),
  };
};

const eventOf = (p: Pick<Now, "hook">) => (p.hook?.event ? { event: p.hook.event } : {});

const find = (s: Shelf, name: string): KeptPlugin => {
  const k = s.read().find((p) => p.name === name);
  if (!k) throw new UserError(`No plugin ${name}`);
  return k;
};

/**
 * A part as you approve it: its files read again, any pin it had kept. Only what you were shown is signed (automated
 * scan c): files changed since install or since you turned it on need the hash `plugins.list` showed you, and files
 * that changed again since are refused.
 */
function approved(s: Shelf, name: string, was: Kept, shownHash?: string): Kept {
  const at = s.folderOf(name);
  const cur = readParts(join(at, "source"), join(at, "copy")).find((p) => p.id === was.id);
  if (!cur) throw new UserError(`${was.id} is gone from ${name}'s files`);
  const seen = shownHash ?? was.hash;
  if (cur.hash !== seen) throw new UserError(`${was.id} changed; list it again`);
  if (Array.isArray(cur.runsIn) && !cur.runsIn.length) throw new UserError(`${was.id} can't run anywhere`);
  const fresh = keptOf(cur);
  if (was.moving || !was.server || !fresh.server) return fresh;
  // Its pin is kept: what it ran when you turned it on before.
  delete fresh.moving;
  return { ...fresh, server: was.server };
}

type PartChange = { name: string; partId: string; on: boolean; confirm?: boolean; hash?: string };

async function setPart(s: Here, a: PartChange) {
  const k = find(s, a.name);
  if (k.disabled && a.on) throw new UserError("Enable this app first");
  const i = k.parts.findIndex((p) => p.id === a.partId);
  if (i < 0) throw new UserError(`${a.name} has no part ${a.partId}`);
  const save = async (next: KeptPlugin) => {
    s.write(s.read().map((p) => (p.name === next.name ? next : p)));
    return view(s, next);
  };
  if (!a.on) {
    return save({
      ...k,
      paused: [...new Set([...(k.paused ?? []), a.partId])],
      on: Object.fromEntries(Object.entries(k.on).filter(([id]) => id !== a.partId)),
    });
  }
  const part = approved(s, a.name, k.parts[i]!, a.hash);
  if (part.moving && !a.confirm) throw new AskFirst(`${a.partId} ${movingWhy(part.moving)}. Turn it on?`);
  const parts = k.parts.map((p, j) => (j === i ? part : p));
  const tree = hashTree(s.folderOf(a.name));
  const rec = await approval(s, a.name, part, tree);
  // Signing may await Keychain UI. Never overwrite a newer decision.
  if (JSON.stringify(find(s, a.name)) !== JSON.stringify(k) || hashTree(s.folderOf(a.name)) !== tree)
    throw new UserError("App changed during approval. Review it again.");
  return save({
    ...k,
    paused: k.paused?.filter((id) => id !== a.partId) ?? [],
    parts,
    on: { ...k.on, [a.partId]: rec },
  });
}

function hookStamp(s: Shelf, dir: string): string {
  const file = join(dir, "plugins.json");
  const st = existsSync(file) ? statSync(file) : null;
  const withHooks = s
    .read()
    .filter((k) => !k.disabled && k.parts.some((p) => p.kind === "hook" && k.on[p.id]));
  const trees = withHooks.map((k) => [k.name, statTree(s.folderOf(k.name))]);
  return JSON.stringify([s.writes(), st ? [st.size, st.mtimeMs, st.ctimeMs] : null, trees]);
}

/** A hook part set to refuse when it fails. */
const closedOf = (s: Shelf, p: Now): { failClosed?: true } =>
  s
    .read()
    .find((k) => k.name === p.plugin)
    ?.failClosed?.includes(p.id)
    ? { failClosed: true }
    : {};

async function setFailClosed(s: Here, name: string, partId: string, on: boolean): Promise<InstalledPlugin> {
  const k = find(s, name);
  if (k.parts.find((p) => p.id === partId)?.kind !== "hook")
    throw new UserError(`${partId} isn't a hook of ${name}`);
  const rest = (k.failClosed ?? []).filter((id) => id !== partId);
  const next: KeptPlugin = { ...k, failClosed: on ? [...rest, partId] : rest };
  s.write(s.read().map((p) => (p.name === name ? next : p)));
  return view(s, next);
}

const place = (p: Now): Placed => ({ ...shown(p), plugin: p.plugin, folder: p.folder });

async function currentParts(s: Shelf) {
  // An unrelated switch must not suppress a fail-closed hook.
  for (let attempt = 0; attempt < 3; attempt++) {
    const version = s.writes();
    const parts = await Promise.all(s.read().map((k) => partsNow(s, k)));
    if (version === s.writes()) return parts.flat();
  }
  throw new UserError("App access changed. Try again.");
}

/** Every plugin's MCP servers, on or off (`on`: its record verifies over its files now). */
async function serversOf(s: Shelf): Promise<McpPart[]> {
  const all = await currentParts(s);
  return all
    .filter((p) => p.kind === "mcp" && p.server)
    .map((p) => ({ ...place(p), kind: "mcp", server: p.server! }));
}

async function forRun(s: Shelf, agent: string, ionTurn: boolean): Promise<RunPlugins> {
  const all = (await currentParts(s)).filter((p) => p.on);
  const here = (p: Now) => p.runsIn === "ion" || p.runsIn.includes(agent);
  const skills = ionTurn
    ? []
    : all.filter((p) => p.kind === "skill" && here(p)).map((p) => ({ ...place(p), kind: "skill" as const }));
  const hooks = all.filter((p) => p.kind === "hook" && p.runsIn === "ion" && p.hook);
  const native = all.filter(
    (p) => !["skill", "mcp", "agent"].includes(p.kind) && p.runsIn !== "ion" && here(p),
  );
  return {
    // No plugin skills on an ion's turn either (Task 2 ruling): ion's own turns stay plain.
    skillRoots: skills.map((p) => p.folder),
    skills,
    // Nor subagents (Plan 27, Review Focus 4): ions stay without plugins.
    agents: ionTurn
      ? []
      : all
          .filter((p) => p.kind === "agent" && here(p))
          .map((p) => ({ ...place(p), kind: "agent" as const })),
    // Nor its servers: an ion's turn has only your own, read-only (Plan 24 Task 6 builder, 2026-11-29).
    mcp: ionTurn
      ? []
      : all
          .filter((p) => p.kind === "mcp" && p.server)
          .map((p) => ({ ...place(p), kind: "mcp", server: p.server! })),
    hooks: ionTurn ? [] : hooks.map((p) => ({ ...place(p), kind: "hook", ...p.hook!, ...closedOf(s, p) })),
    native: ionTurn ? [] : native.map(place),
  };
}

/** A catalog read at a commit (none: its default branch now); nothing installed. */
async function readOne(o: Opts, source: string, commit?: string, local?: boolean): Promise<PluginCatalog> {
  const got = await fetched(o.fetch ?? gitFetch, {
    ...{ url: source, commit, local, plugins: o.dir, sandboxFor: o.sandboxFor },
  });
  try {
    await got.tree();
    return readCatalog(got.dir, source, got.commit);
  } finally {
    got.drop();
  }
}

/** Each plugin's source looked at now; a newer commit's changes are kept, one that can't be read is skipped. */
async function checkAll(s: Here, o: Opts): Promise<InstalledPlugin[]> {
  for (const k of s.read()) {
    if (k.source.startsWith("builtin:") || k.source.startsWith("chat:")) continue;
    const u = await checkOne(o, k).catch((e: Error) => {
      console.warn(`plugins: ${k.name}: couldn't look for an update: ${e.message}`);
      return undefined;
    });
    if (u !== undefined) s.updates.set(k.name, u);
  }
  return Promise.all(s.read().map((k) => view(s, k)));
}

async function update(s: Here, o: Opts, name: string): Promise<InstalledPlugin> {
  const k = find(s, name);
  if (k.disabled) throw new UserError("Enable this app before updating");
  const u = s.updates.get(name);
  if (!u || u.commit === k.commit) throw new UserError(`No update for ${name}: check again`);
  const next = await applyUpdate(s, o, k, u);
  s.updates.set(name, null);
  return view(s, next);
}

function catalogsFor(o: Opts): Plugins["catalogs"] {
  const kept = catalogsOf(o.dir);
  return {
    list: () => kept.list(),
    async add(source, a = {}) {
      const c = { ...(await readOne(o, source, undefined, a.local)), source };
      kept.save(c);
      return c;
    },
    remove(source) {
      if (!kept.list().some((c) => sameSource(c.source, source))) throw new UserError(`No catalog ${source}`);
      kept.remove(source);
    },
  };
}

function browsing(s: Here, o: Opts): Pick<Plugins, "guide" | "preview"> {
  return {
    guide: async (name) => {
      const k = find(s, name);
      const at = s.folderOf(name);
      const parts = readParts(join(at, "source"), join(at, "copy"));
      return parts.flatMap((p) => {
        if (p.kind !== "skill" || !k.parts.some((x) => x.id === p.id && x.hash === p.hash)) return [];
        const skill = copied({ ...p, kind: "skill", plugin: name, on: false }, o.dir);
        return skill
          ? [{ id: p.id, name: skill.name, description: skill.description, body: skill.body }]
          : [];
      });
    },
    preview: () =>
      s.read().map(({ name, source, parts, on, disabled, githubExpires, githubLogin, paused }) => ({
        ...(source === "builtin:github" && githubLogin ? { githubLogin } : {}),
        disabled: !!disabled,
        ...(Object.values(on).some((r) => r.temporary) ? { temporary: true } : {}),
        parts: parts.map((p) => ({
          id: p.id,
          kind: p.kind,
          uses: p.uses,
          on: !!on[p.id],
          hash: p.hash,
          ...eventOf(p),
        })),
        name,
        source,
        setup: parts.some(
          (p) =>
            p.kind === "mcp" &&
            !paused?.includes(p.id) &&
            (!on[p.id] || (!!githubExpires && Date.now() >= githubExpires)),
        ),
        mcpOff: parts.some((p) => p.kind === "mcp" && !on[p.id]),
      })),
  };
}
function enableApp(s: Here, name: string, enabled: boolean) {
  find(s, name);
  s.write(
    s.read().map((k) => {
      if (k.name !== name) return k;
      // A later app-level resume cannot authorize a hook on a different tab.
      const on = { ...k.on };
      if (!enabled || k.disabled) for (const part of k.parts) if (part.kind === "hook") delete on[part.id];
      return { ...k, on, disabled: !enabled };
    }),
  );
}
export function createPlugins(o: Opts): Plugins {
  const s: Here = {
    ...shelfOf(o.dir, o.sign),
    ...(o.place ? { place: o.place } : {}),
    ...(o.lastUsed ? { lastUsed: o.lastUsed } : {}),
    updates: updatesOf(o.dir),
  };
  return {
    dir: o.dir,
    ...browsing(s, o),
    list: async () => Promise.all(s.read().map((k) => view(s, k))),
    draft: async (d) => view(s, await stageApp(s, o, d, "chat:" + d.category)),
    add: async (source, commit, a = {}) =>
      view(
        s,
        preset(source)
          ? await stageApp(s, o, preset(source)!, source)
          : await add(s, o, { source, ...(commit ? { commit } : {}), ...a }),
      ),
    catalog: (source, commit, a = {}) => readOne(o, source, commit, a.local),
    setPart: (name, partId, on, a = {}) => setPart(s, { name, partId, on, ...a }),
    githubExpiry: (expires, login) => saveGithubExpiry(s, expires, o.rejected, login),
    setEnabled: (name, enabled) => enableApp(s, name, enabled),
    async remove(name) {
      find(s, name);
      rmSync(s.folderOf(name), { recursive: true, force: true });
      s.write(s.read().filter((p) => p.name !== name));
      s.updates.set(name, null);
    },
    forRun: (agent, ionTurn) => forRun(s, agent, ionTurn),
    servers: () => serversOf(s),
    setFailClosed: (name, partId, on) => setFailClosed(s, name, partId, on),
    review: (name, partId) => reviewPart(s, o, find(s, name), partId),
    checkUpdates: () => checkAll(s, o),
    update: (name) => update(s, o, name),
    catalogs: catalogsFor(o),
    hookStamp: () => hookStamp(s, o.dir),
    hooksOn: () =>
      s
        .read()
        .some(
          ({ disabled, parts, on }) =>
            !disabled && parts.some((p) => p.kind === "hook" && p.runsIn === "ion" && on[p.id]),
        ),
  };
}

/** ion's plugins: beside your skills in ion's home; a server at its newest version is pinned at install. */
export const ionPlugins = (o: {
  configFile: string;
  dataDir: string;
  sign: Sign;
  net: Net;
  rejected?: () => void;
  lastUsed?: (name: string) => string | null;
}): Plugins =>
  createPlugins({
    ...(o.rejected ? { rejected: o.rejected } : {}),
    ...(o.lastUsed ? { lastUsed: o.lastUsed } : {}),
    dir: pluginsDirOf(o.configFile),
    sign: o.sign,
    latest: (kind, name) => latestVersion(o.net, kind, name),
    // Each fetch in a sandbox of its own scratch folder, always (scan, 2026-11-28): nothing has to pass one in.
    sandboxFor: (dir) => fetchSandbox({ dataDir: o.dataDir, configFile: o.configFile }, dir),
  });
