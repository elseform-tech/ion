import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PartChange, PluginUpdate, PluginUse } from "@ion/schema";
import { UserError } from "../../api/errors.js";
import { type AddOpts, enter, readPinned, staged } from "./add.js";
import { factsOf } from "./facts.js";
import { scratchOf } from "./paths.js";
import { type Kept, type KeptPlugin, partsNow, type Shelf } from "./shelf.js";

/**
 * Updates (the user, 2026-11-28): ion looks for a newer commit of each plugin's source on a quiet night (and when you
 * ask), and says what it would change, part by part. Nothing moves until you click Update; then the parts you had on
 * whose files are the same stay on, and changed or new ones start off. Never an update by itself.
 */

/** Found updates, by plugin name, beside plugins.json (`plugins.` names are ion's own: install.ts). */
export type Updates = {
  get(name: string): PluginUpdate | undefined;
  set(name: string, u: PluginUpdate | null): void;
};

export function updatesOf(dir: string): Updates {
  const file = join(dir, "plugins.updates.json");
  const read = (): Record<string, PluginUpdate> => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Record<string, PluginUpdate>;
    } catch {
      return {};
    }
  };
  return {
    get: (name) => read()[name],
    set(name, u) {
      const all = read();
      if (u) all[name] = u;
      else delete all[name];
      if (existsSync(dir)) writeFileSync(file, JSON.stringify(all, null, 2), { mode: 0o600 });
    },
  };
}

const newUses = (was: PluginUse[], now: PluginUse[]) => now.filter((u) => !was.includes(u));

/** What the newer parts change, by id: changed (with anything it newly uses), new, removed. */
function changesOf(was: Kept[], now: (Kept & { folder: string })[]): PartChange[] {
  const before = new Map(was.map((p) => [p.id, p]));
  const after = new Map(now.map((p) => [p.id, p]));
  const shown = (p: Kept & { folder?: string }, change: PartChange["change"], uses: PluginUse[] = []) => {
    const f = p.folder ? factsOf({ ...p, on: false, folder: p.folder }, {}) : {};
    return {
      ...{ id: p.id, kind: p.kind, change, runsIn: p.runsIn },
      ...(uses.length ? { newUses: uses } : {}),
      ...(f.line ? { line: f.line } : {}),
      ...(f.tokens ? { tokens: f.tokens } : {}),
    };
  };
  return [
    ...now.flatMap((p) => {
      const old = before.get(p.id);
      if (!old) return [shown(p, "new", p.uses)];
      return old.hash === p.hash ? [] : [shown(p, "changed", newUses(old.uses, p.uses))];
    }),
    ...was.filter((p) => !after.has(p.id)).map((p) => shown(p, "removed")),
  ];
}

/** A scratch plugins folder for one staged version; `drop` removes it. */
function scratch(o: AddOpts) {
  mkdirSync(scratchOf(o.dir), { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(scratchOf(o.dir), "u-"));
  return { dir, drop: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The plugin's source at its default branch now: its newer commit and what that changes, or null (none newer). */
export async function checkOne(o: AddOpts, k: KeptPlugin): Promise<PluginUpdate | null> {
  const tmp = scratch(o);
  try {
    const src = {
      source: k.source,
      ...(k.path ? { path: k.path } : {}),
      ...(k.local ? { local: true } : {}),
    };
    const got = await staged(o, tmp.dir, src);
    if (got.commit === k.commit) return null;
    const folder = join(tmp.dir, got.name);
    const parts = await readPinned(o, folder);
    const changes = changesOf(k.parts, parts);
    if (!changes.length && got.name === k.name) return null;
    return { commit: got.commit, checkedAt: new Date().toISOString(), parts: changes };
  } finally {
    tmp.drop();
  }
}

function swapShelf(
  s: Shelf,
  version: number,
  incoming: string,
  paths: { folder: string; old: string },
): Shelf {
  const { folder, old } = paths;
  return {
    ...s,
    folderOf: () => incoming,
    write(entries) {
      if (s.writes() !== version) throw new UserError("App access changed. Check for updates again.");
      renameSync(folder, old);
      try {
        renameSync(incoming, folder);
        s.write(entries);
      } catch (e) {
        if (!existsSync(incoming)) renameSync(folder, incoming);
        renameSync(old, folder);
        throw e;
      }
    },
  };
}

/**
 * Moves the plugin to the update's commit: its new folder written beside, the old one swapped out and removed once the
 * new is in. The parts on now whose files are the same stay on (signed again for the new folder); the rest start off.
 */
export async function applyUpdate(s: Shelf, o: AddOpts, k: KeptPlugin, u: PluginUpdate): Promise<KeptPlugin> {
  const version = s.writes();
  const wasOn = new Map(
    (await partsNow(s, k)).filter((p) => p.on && !p.temporary).map((p) => [p.id, p.hash]),
  );
  const tmp = scratch(o);
  const folder = s.folderOf(k.name);
  const old = `${folder}.old-${Date.now()}`;
  try {
    // Still a folder you added (tour, 2026-11-29: an update dropped "local", so it read as pinned).
    const src = {
      source: k.source,
      commit: u.commit,
      ...(k.path ? { path: k.path } : {}),
      ...(k.local ? { local: true } : {}),
    };
    const got = await staged(o, tmp.dir, src);
    if (got.name !== k.name)
      throw new UserError(`Its name is ${got.name} at that commit: install it on its own`);
    const carry = {
      failClosed: k.failClosed ?? [],
      on: async (next: KeptPlugin, tree: string) => {
        const same = next.parts.filter((p) => wasOn.get(p.id) === p.hash);
        const marks = await Promise.all(
          same.map(async (p) => [p.id, await s.markOf(k.name, p, tree)] as const),
        );
        return Object.fromEntries(marks.map(([id, mark]) => [id, { mark, tree }]));
      },
    };
    // Keep serving the old tree until verification finishes. No await during the swap.
    const incoming = join(tmp.dir, got.name);
    const stagedShelf = swapShelf(s, version, incoming, { folder, old });
    const next = await enter(stagedShelf, o, {
      name: k.name,
      notes: got.notes,
      src,
      commit: got.commit,
      carry,
    });
    rmSync(old, { recursive: true, force: true });
    return next;
  } finally {
    tmp.drop();
  }
}
