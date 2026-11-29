import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Latest } from "./shelf.js";
import { type Fetch, fetched, gitFetch, type SandboxFor, writePlugin } from "./install.js";
import { pinned } from "./moving.js";
import { type ReadPart, readParts } from "./parts.js";
import { type KeptPlugin, keptOf, type Shelf } from "./shelf.js";
import { hashTree } from "./tree.js";

/** What installing needs: ion's plugins folder, how to fetch, and how to find a package's newest version. */
export type AddOpts = { dir: string; latest?: Latest; fetch?: Fetch; sandboxFor?: SandboxFor };

export type Source = { source: string; commit?: string; path?: string; local?: boolean };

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

/** Its parts read from its folder in ion's home and any moving server pinned. */
export const readPinned = (o: AddOpts, folder: string): Promise<ReadPart[]> =>
  Promise.all(readParts(join(folder, "source"), join(folder, "copy")).map((p) => pin(o.latest, p)));

/**
 * What an update keeps (Task 6): the parts you had on whose files didn't change, turned on again for the new folder,
 * and your fail-closed settings for the hooks still there.
 */
type Carry = { on: (k: KeptPlugin, tree: string) => Promise<KeptPlugin["on"]>; failClosed?: string[] };

type Entry = { name: string; notes: string[]; src: Source; commit: string; carry?: Carry };

/** Its parts read and pinned, and its entry written; an install that fails here leaves no folder (Minor 3). */
export async function enter(s: Shelf, o: AddOpts, at: Entry): Promise<KeptPlugin> {
  const folder = s.folderOf(at.name);
  try {
    const parts = await readPinned(o, folder);
    const tree = hashTree(folder);
    const kept: KeptPlugin = {
      ...{
        name: at.name,
        source: at.src.source,
        ...(at.src.path ? { path: at.src.path } : {}),
        ...(at.src.local ? { local: true as const } : {}),
        commit: at.commit,
        at: new Date().toISOString(),
      },
      ...{ hash: tree, notes: at.notes, parts: parts.map(keptOf), on: {} },
    };
    if (at.carry) {
      kept.on = await at.carry.on(kept, tree);
      const ids = new Set(kept.parts.map((p) => p.id));
      const closed = (at.carry.failClosed ?? []).filter((id) => ids.has(id));
      if (closed.length) kept.failClosed = closed;
    }
    s.write([...s.read().filter((p) => p.name !== at.name), kept]);
    return kept;
  } catch (e) {
    rmSync(folder, { recursive: true, force: true });
    throw e;
  }
}

/** Fetches the source at its commit (none: the default branch's now) and writes it into `plugins` as `<name>/`. */
export async function staged(o: AddOpts, plugins: string, src: Source) {
  const got = await fetched(o.fetch ?? gitFetch, {
    url: src.source,
    ...src,
    plugins: o.dir,
    sandboxFor: o.sandboxFor,
  });
  try {
    mkdirSync(plugins, { recursive: true, mode: 0o700 });
    const { name, notes } = await writePlugin(plugins, got.dir, src.path, got.tree);
    return { name, notes, commit: got.commit };
  } finally {
    got.drop();
  }
}

/** Installs a plugin: fetched, written into ion's home, every part off. */
export async function add(s: Shelf, o: AddOpts, src: Source): Promise<KeptPlugin> {
  const { name, notes, commit } = await staged(o, o.dir, src);
  return enter(s, o, { name, notes, src, commit });
}
