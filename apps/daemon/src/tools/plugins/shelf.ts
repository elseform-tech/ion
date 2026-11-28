import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginPart } from "@ion/schema";
import { type Sign, sameMark } from "../../secrets/consent-key.js";
import type { Moving } from "./moving.js";
import { type HookSpec, type Obj, type ReadPart, readParts } from "./parts.js";

/**
 * Where installed plugins are kept (`<plugins>/plugins.json`, beside each plugin's folder) and how a part counts as on:
 * its record is signed with ion's consent key over the part's hash and what it runs (as servers and hooks are), so a
 * record written by hand never verifies, and a changed file turns the part off until you turn it on again.
 */

/** A part as kept: what was read at install (or when you last turned it on), with any pin. */
export type Kept = Omit<ReadPart, "folder">;
export type KeptPlugin = {
  name: string;
  source: string;
  path?: string;
  commit: string;
  hash: string;
  notes: string[];
  parts: Kept[];
  /** Each part turned on, by id: its consent mark. */
  on: Record<string, string>;
};

/** A part as a run gets it: its place in ion's home. */
export type Placed = PluginPart & { plugin: string; folder: string };
type HookPart = Placed & { kind: "hook" } & HookSpec;
type McpPart = Placed & { kind: "mcp"; server: Obj };
/** `native`: the parts an agent loads itself (commands, subagents, output styles, Claude-only hooks). */
export type RunPlugins = {
  skillRoots: string[];
  hooks: HookPart[];
  mcp: McpPart[];
  native: Placed[];
};

/** The newest version of a package, or null when ion can't tell. */
export type Latest = (kind: Moving["kind"], name: string) => Promise<string | null>;

/** A kept part as it is now: where it is, whether it's on, why not, and whether its files changed. */
export type Now = Placed & Kept & { changed: boolean };

export type Shelf = {
  read(): KeptPlugin[];
  write(plugins: KeptPlugin[]): void;
  markOf(name: string, p: Kept): Promise<string>;
  folderOf(name: string): string;
};

export const movingWhy = (m: Moving) =>
  `runs ${m.name} at its newest version, which can change on every start`;

export function shelfOf(dir: string, sign: Sign): Shelf {
  const file = join(dir, "plugins.json");
  return {
    read() {
      try {
        const v = JSON.parse(readFileSync(file, "utf8")) as {
          plugins?: KeptPlugin[];
        };
        return Array.isArray(v.plugins) ? v.plugins : [];
      } catch {
        return [];
      }
    },
    write(plugins) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ plugins }, null, 2), { mode: 0o600 });
      renameSync(tmp, file);
    },
    markOf: (name, p) =>
      sign(`plugin:${JSON.stringify([name, p.id, p.hash, p.server ?? null, p.hook ?? null])}`),
    folderOf: (name) => join(dir, name),
  };
}

/** A part as kept: without its place on disk. */
export function keptOf(p: ReadPart): Kept {
  const k: Kept & { folder?: string } = { ...p };
  delete k.folder;
  return k;
}

/** Why a part is off or where it can't run, in a line. */
function whyOf(p: Kept, changed: boolean, wasOn: boolean): string | undefined {
  const since = wasOn ? "you turned it on" : "install";
  const whys = [
    changed ? `its files changed since ${since}` : null,
    p.moving ? movingWhy(p.moving) : null,
    p.why ?? null,
  ].filter((w): w is string => w !== null);
  return whys.length ? whys.join("; ") : undefined;
}

/** Each kept part as it is now: its files read again; on only while its mark verifies and nothing changed. */
export async function partsNow(s: Shelf, k: KeptPlugin): Promise<Now[]> {
  const at = s.folderOf(k.name);
  const here = new Map(readParts(join(at, "source"), join(at, "copy")).map((p) => [p.id, p]));
  return Promise.all(
    k.parts.map(async (p): Promise<Now> => {
      const cur = here.get(p.id);
      const changed = cur?.hash !== p.hash;
      const mark = k.on[p.id];
      const on = !changed && mark !== undefined && sameMark(mark, await s.markOf(k.name, p).catch(() => ""));
      const why = whyOf(p, changed, mark !== undefined);
      const now: Now = {
        ...p,
        plugin: k.name,
        folder: cur?.folder ?? at,
        on,
        changed,
      };
      delete now.why;
      return why ? { ...now, why } : now;
    }),
  );
}

/** A part as `plugins.list` shows it. */
export const shown = (p: Now): PluginPart => ({
  id: p.id,
  kind: p.kind,
  runsIn: p.runsIn,
  on: p.on,
  uses: p.uses,
  ...(p.why ? { why: p.why } : {}),
});
