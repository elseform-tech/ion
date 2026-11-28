import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { type SandboxKind, sandboxKind } from "@ion/adapter-kit";
import type { InstalledPlugin, PluginCatalog, PluginPart } from "@ion/schema";
import { getHarness, listedHarnessIds } from "../../adapters/registry.js";
import { AskFirst, UserError } from "../../api/errors.js";
import type { Sign } from "../../secrets/consent-key.js";
import type { Net } from "../../secrets/oauth-net.js";
import { latestVersion } from "../registry.js";
import { fetchSandbox } from "../../runs/sandbox.js";
import { readCatalog } from "./catalog.js";
import { pluginsDirOf } from "./paths.js";
import { type Fetch, fetched, gitFetch, type SandboxFor, writePlugin } from "./install.js";
import { pinned } from "./moving.js";
import { type ReadPart, readParts } from "./parts.js";
import {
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

export type { Latest, SkillPart } from "./shelf.js";
export type { SandboxFor } from "./install.js";
import type { RunPlugins } from "./shelf.js";

/**
 * Plugins in ion's home (Plan 24 Task 1): installed from a pinned git source, split into parts, each off until you turn
 * it on. A part is on while its files are what you turned on (shelf.ts): a changed file turns it off, with the reason,
 * until you turn it on again.
 */
export type Plugins = {
  dir: string;
  list(): Promise<InstalledPlugin[]>;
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
  setFailClosed(name: string, partId: string, on: boolean): Promise<void>;
  /**
   * A cheap stamp of what a run's hook parts come from: plugins.json (written by ion, or as it is on disk) and the
   * files of each plugin with a hook part on. When it changes, `forRun` checks them again (re-review, 2026-11-28).
   */
  hookStamp(): string;
  /** Whether any hook part ion runs is turned on (its record, not checked: `forRun` checks it). */
  hooksOn(): boolean;
  /** What a run gets: on ion's own turns, no hooks, no skills and nothing native (Global Constraints). */
  forRun(agent: string, ionTurn: boolean): Promise<RunPlugins>;
};

/**
 * Where hooks run here: this computer's sandbox, and the agents (their names) with no after-tool hook of their own for
 * ion (Plan 24 Task 5).
 */
export type Place = () => { sandbox: SandboxKind; afterless: string[] };

type Opts = {
  dir: string;
  sign: Sign;
  latest?: Latest;
  fetch?: Fetch;
  sandboxFor?: SandboxFor;
  place?: Place;
};

/** This computer's sandbox, and the agents ion knows that have no after-tool hook for it. */
const herePlace: Place = () => ({
  sandbox: sandboxKind(),
  afterless: listedHarnessIds().flatMap((id) => {
    const h = getHarness(id);
    return h && !h.adapter.afterCall ? [h.label] : [];
  }),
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

const view = async (s: Shelf, k: KeptPlugin): Promise<InstalledPlugin> => ({
  ...{
    name: k.name,
    source: k.source,
    ...(k.path ? { path: k.path } : {}),
    ...(k.local ? { local: true as const } : {}),
    commit: k.commit,
    hash: k.hash,
  },
  ...(k.notes.length ? { notes: k.notes } : {}),
  parts: (await partsNow(s, k)).map((p) => placed({ ...shown(p), ...eventOf(p) }, (s.place ?? herePlace)())),
});

const eventOf = (p: Now) => (p.hook?.event ? { event: p.hook.event } : {});

/** A moving server pinned to its newest version now, when ion read its package and can find that version. */
async function pin(latest: Latest | undefined, p: ReadPart): Promise<ReadPart> {
  const name = p.moving?.name;
  if (!p.moving || !p.server || !latest || name === undefined || p.moving.kind === "docker") return p;
  const kind = p.moving.kind;
  const v = await latest(kind, name).catch(() => null);
  if (!v || !/^\d+\.\d+\.\d+$/.test(v)) return p;
  const server = pinned(p.server, p.moving, v);
  if (!server) return p;
  const done: ReadPart = { ...p, server };
  delete done.moving;
  return done;
}

/** Its parts read and pinned, and its entry written; an install that fails here leaves no folder (Minor 3). */
async function enter(s: Shelf, o: Opts, at: { name: string; notes: string[]; src: Source; commit: string }) {
  const folder = s.folderOf(at.name);
  try {
    const parts = await Promise.all(
      readParts(join(folder, "source"), join(folder, "copy")).map((p) => pin(o.latest, p)),
    );
    const kept: KeptPlugin = {
      ...{
        name: at.name,
        source: at.src.source,
        ...(at.src.path ? { path: at.src.path } : {}),
        ...(at.src.local ? { local: true as const } : {}),
        commit: at.commit,
      },
      ...{ hash: hashTree(folder), notes: at.notes, parts: parts.map(keptOf), on: {} },
    };
    s.write([...s.read().filter((p) => p.name !== at.name), kept]);
    return kept;
  } catch (e) {
    rmSync(folder, { recursive: true, force: true });
    throw e;
  }
}

type Source = { source: string; commit?: string; path?: string; local?: boolean };

async function add(s: Shelf, o: Opts, src: Source) {
  const got = await fetched(o.fetch ?? gitFetch, {
    url: src.source,
    ...src,
    plugins: o.dir,
    sandboxFor: o.sandboxFor,
  });
  try {
    mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    const { name, notes } = await writePlugin(o.dir, got.dir, src.path, got.tree);
    return await view(s, await enter(s, o, { name, notes, src, commit: got.commit }));
  } finally {
    got.drop();
  }
}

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

async function setPart(s: Shelf, a: PartChange) {
  const k = find(s, a.name);
  const i = k.parts.findIndex((p) => p.id === a.partId);
  if (i < 0) throw new UserError(`${a.name} has no part ${a.partId}`);
  const save = async (next: KeptPlugin) => {
    s.write(s.read().map((p) => (p.name === next.name ? next : p)));
    return view(s, next);
  };
  if (!a.on) {
    return save({
      ...k,
      on: Object.fromEntries(Object.entries(k.on).filter(([id]) => id !== a.partId)),
    });
  }
  const part = approved(s, a.name, k.parts[i]!, a.hash);
  if (part.moving && !a.confirm) throw new AskFirst(`${a.partId} ${movingWhy(part.moving)}. Turn it on?`);
  const parts = k.parts.map((p, j) => (j === i ? part : p));
  const tree = hashTree(s.folderOf(a.name));
  const rec = { mark: await s.markOf(a.name, part, tree), tree };
  return save({ ...k, parts, on: { ...k.on, [a.partId]: rec } });
}

function hookStamp(s: Shelf, dir: string): string {
  const file = join(dir, "plugins.json");
  const st = existsSync(file) ? statSync(file) : null;
  const withHooks = s.read().filter((k) => k.parts.some((p) => p.kind === "hook" && k.on[p.id]));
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

async function setFailClosed(s: Shelf, name: string, partId: string, on: boolean): Promise<void> {
  const k = find(s, name);
  if (k.parts.find((p) => p.id === partId)?.kind !== "hook")
    throw new UserError(`${partId} isn't a hook of ${name}`);
  const rest = (k.failClosed ?? []).filter((id) => id !== partId);
  const next: KeptPlugin = { ...k, failClosed: on ? [...rest, partId] : rest };
  s.write(s.read().map((p) => (p.name === name ? next : p)));
}

async function forRun(s: Shelf, agent: string, ionTurn: boolean): Promise<RunPlugins> {
  const all = (await Promise.all(s.read().map((k) => partsNow(s, k)))).flat().filter((p) => p.on);
  const here = (p: Now) => p.runsIn === "ion" || p.runsIn.includes(agent);
  const place = (p: Now): Placed => ({
    ...shown(p),
    plugin: p.plugin,
    folder: p.folder,
  });
  const skills = ionTurn
    ? []
    : all.filter((p) => p.kind === "skill" && here(p)).map((p) => ({ ...place(p), kind: "skill" as const }));
  const hooks = all.filter((p) => p.kind === "hook" && p.runsIn === "ion" && p.hook);
  const native = all.filter((p) => p.kind !== "skill" && p.kind !== "mcp" && p.runsIn !== "ion" && here(p));
  return {
    // No plugin skills on an ion's turn either (Task 2 ruling): ion's own turns stay plain.
    skillRoots: skills.map((p) => p.folder),
    skills,
    mcp: all
      .filter((p) => p.kind === "mcp" && p.server)
      .map((p) => ({ ...place(p), kind: "mcp", server: p.server! })),
    hooks: ionTurn ? [] : hooks.map((p) => ({ ...place(p), kind: "hook", ...p.hook!, ...closedOf(s, p) })),
    native: ionTurn ? [] : native.map(place),
  };
}

export function createPlugins(o: Opts): Plugins {
  const s = { ...shelfOf(o.dir, o.sign), ...(o.place ? { place: o.place } : {}) };
  return {
    dir: o.dir,
    list: async () => Promise.all(s.read().map((k) => view(s, k))),
    add: (source, commit, a = {}) => add(s, o, { source, ...(commit ? { commit } : {}), ...a }),
    async catalog(source, commit, a = {}) {
      const got = await fetched(o.fetch ?? gitFetch, {
        ...{ url: source, commit, local: a.local, plugins: o.dir, sandboxFor: o.sandboxFor },
      });
      try {
        await got.tree();
        return readCatalog(got.dir, source, got.commit);
      } finally {
        got.drop();
      }
    },
    setPart: (name, partId, on, a = {}) => setPart(s, { name, partId, on, ...a }),
    async remove(name) {
      find(s, name);
      rmSync(s.folderOf(name), { recursive: true, force: true });
      s.write(s.read().filter((p) => p.name !== name));
    },
    forRun: (agent, ionTurn) => forRun(s, agent, ionTurn),
    setFailClosed: (name, partId, on) => setFailClosed(s, name, partId, on),
    hookStamp: () => hookStamp(s, o.dir),
    hooksOn: () =>
      s.read().some((k) => k.parts.some((p) => p.kind === "hook" && p.runsIn === "ion" && k.on[p.id])),
  };
}

/** ion's plugins: beside your skills in ion's home; a server at its newest version is pinned at install. */
export const ionPlugins = (o: { configFile: string; dataDir: string; sign: Sign; net: Net }): Plugins =>
  createPlugins({
    dir: pluginsDirOf(o.configFile),
    sign: o.sign,
    latest: (kind, name) => latestVersion(o.net, kind, name),
    // Each fetch in a sandbox of its own scratch folder, always (scan, 2026-11-28): nothing has to pass one in.
    sandboxFor: (dir) => fetchSandbox({ dataDir: o.dataDir, configFile: o.configFile }, dir),
  });
