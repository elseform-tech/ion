import { KeychainError } from "../../secrets/index.js";
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginPart } from "@ion/schema";
import { type Sign, sameMark } from "../../secrets/consent-key.js";
import type { Moving } from "./moving.js";
import { type HookSpec, type Obj, type ReadPart, readParts } from "./parts.js";
import { hashTree } from "./tree.js";

/**
 * Where installed plugins are kept (`<plugins>/plugins.json`, beside each plugin's folder) and how a part counts as on:
 * its record is signed with ion's consent key over the part's hash and what it runs (as servers and hooks are), so a
 * record written by hand never verifies, and a changed file turns the part off until you turn it on again. The record
 * also holds the hash of the plugin's whole folder then: a file changed or added anywhere turns every part off.
 */

/** A part you turned on: its consent mark, and the hash of the plugin's whole folder when you did. */
type OnRecord = { mark: string; tree: string; temporary?: true };

/** A part as kept: what was read at install (or when you last turned it on), with any pin. */
export type Kept = Omit<ReadPart, "folder">;
export type KeptPlugin = {
  name: string;
  source: string;
  path?: string;
  /** A folder or file:// source you asked for: not pinned. */
  local?: true;
  commit: string;
  /** When it was installed (or last updated). */
  at?: string;
  hash: string;
  notes: string[];
  parts: Kept[];
  /** Each part turned on, by id. */
  disabled?: boolean;
  githubExpires?: number;
  githubLogin?: string;
  paused?: string[];
  on: Record<string, OnRecord>;
  /**
   * Hook parts that refuse the call when they fail (crash, hang, an answer ion can't read), by id; off by default
   * (Task 3 review, Minor 8). Only ever stricter, so not part of what you approved.
   */
  failClosed?: string[];
};

/** A part as a run gets it: its place in ion's home. */
export type Placed = PluginPart & { plugin: string; folder: string };
type HookPart = Placed & { kind: "hook"; failClosed?: true } & HookSpec;
export type McpPart = Placed & { kind: "mcp"; server: Obj };
/** A skill part as a run gets it: its plugin, its folder in ion's copy and its hash, as checked now. */
export type SkillPart = Placed & { kind: "skill" };
/** A subagent part as a run gets it: its plugin, its file in ion's copy (`folder`) and its hash, as checked now. */
export type AgentPart = Placed & { kind: "agent" };
/**
 * `native`: the parts an agent loads itself (commands, output styles, Claude-only hooks). `skills`: the skill parts
 * whose folders `skillRoots` lists. `agents`: the subagents on, for every agent (Plan 27).
 */
export type RunPlugins = {
  skillRoots: string[];
  skills: SkillPart[];
  agents: AgentPart[];
  hooks: HookPart[];
  mcp: McpPart[];
  native: Placed[];
};

/** The newest version of a package, or null when ion can't tell. */
export type Latest = (kind: "npm" | "pypi", name: string) => Promise<string | null>;

/** A kept part as it is now: where it is, whether it's on, why not, and whether its files changed. */
export type Now = Omit<Placed, "hash" | "changed"> & Kept & { changed: boolean; current: string };

export type Shelf = {
  /** Where hooks run here (index.ts `Place`); absent: this computer as it is. */
  place?: () => { sandbox: "seatbelt" | "bwrap" | "none"; afterless: string[] };
  /** How many times plugins.json was written by this ion (every on/off, add, remove, setting). */
  writes(): number;
  read(): KeptPlugin[];
  write(plugins: KeptPlugin[]): void;
  markOf(name: string, p: Kept, tree: string, mode?: "temporary" | "verify"): Promise<string>;
  folderOf(name: string): string;
};

export const movingWhy = (m: Moving) =>
  m.name
    ? `runs ${m.name} at its newest version, which can change on every start`
    : "runs a package whose version ion can't tell, which can change on every start";

// Local grants never go to disk. A matching installation must still pass the usual
// part, tree and signature checks each time. The signing key lasts one daemon only.
const installation = (k: KeptPlugin) => JSON.stringify([k.name, k.source, k.commit, k.at, k.hash]);
type Grants = Map<string, KeptPlugin["on"]>;
function splitGrants(plugins: KeptPlugin[]) {
  const next: Grants = new Map();
  const persistent = plugins.map((k) => {
    const on: KeptPlugin["on"] = {};
    const local: KeptPlugin["on"] = {};
    for (const [id, rec] of Object.entries(k.on)) {
      if (rec.temporary) local[id] = rec;
      else on[id] = rec;
    }
    if (Object.keys(local).length) next.set(installation(k), local);
    return { ...k, on };
  });
  return { next, persistent };
}
function restore(k: KeptPlugin, grants: Grants) {
  const on = Object.fromEntries(Object.entries(k.on).filter(([, rec]) => !rec.temporary));
  return { ...k, on: { ...on, ...grants.get(installation(k)) } };
}

export function shelfOf(dir: string, sign: Sign): Shelf {
  const file = join(dir, "plugins.json");
  let written = 0;
  let grants: Grants = new Map();
  const key = randomBytes(32);
  return {
    writes: () => written,
    read() {
      try {
        const v = JSON.parse(readFileSync(file, "utf8")) as {
          plugins?: KeptPlugin[];
        };
        return Array.isArray(v.plugins) ? v.plugins.map((k) => restore(k, grants)) : [];
      } catch {
        return [];
      }
    },
    write(plugins) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      const { next, persistent } = splitGrants(plugins);
      writeFileSync(tmp, JSON.stringify({ plugins: persistent }, null, 2), { mode: 0o600 });
      renameSync(tmp, file);
      grants = next;
      written++;
    },
    // All a run is given by: what it is, where it runs, what it uses, its files, what it runs (Task 1 review, Minor 1).
    markOf: async (name, p, tree, mode) => {
      const payload = `plugin:${JSON.stringify([name, p.id, p.kind, p.runsIn, p.uses, p.hash, p.server ?? null, p.hook ?? null, p.moving ?? null, tree])}`;
      return mode === "temporary"
        ? createHmac("sha256", key).update(payload).digest("hex")
        : sign(payload, mode);
    },
    folderOf: (name) => join(dir, name),
  };
}

/** A part as kept: without its place on disk. */
export function keptOf(p: ReadPart): Kept {
  const k: Kept & { folder?: string } = { ...p };
  delete k.folder;
  return k;
}

type Seen = { changed: boolean; treeChanged: boolean; wasOn: boolean };

/** Why a part is off or where it can't run, in a line. */
function whyOf(p: Kept, seen: Seen): string | undefined {
  const since = seen.wasOn ? "you turned it on" : "install";
  let change: string | null = null;
  if (seen.changed) change = `its files changed since ${since}`;
  else if (seen.treeChanged) change = `the plugin's files changed since ${since}`;
  const whys = [change, p.moving ? movingWhy(p.moving) : null, p.why ?? null].filter(
    (w): w is string => w !== null,
  );
  return whys.length ? whys.join("; ") : undefined;
}

/** Whether a part you turned on still verifies: its record is ion's, over what's there now. */
async function verifies(s: Shelf, k: KeptPlugin, p: Kept, tree: string): Promise<boolean> {
  const rec = k.on[p.id];
  if (!rec || typeof rec.mark !== "string" || rec.tree !== tree) return false;
  const expected = await s.markOf(k.name, p, tree, rec.temporary ? "temporary" : "verify").catch(() => null);
  return !!expected && sameMark(rec.mark, expected);
}

/**
 * Each kept part as it is now: its files read again, and the plugin's whole folder hashed again; on only while its
 * record verifies and nothing changed.
 */
export async function partsNow(s: Shelf, k: KeptPlugin): Promise<Now[]> {
  const at = s.folderOf(k.name);
  const tree = hashTree(at);
  const here = new Map(readParts(join(at, "source"), join(at, "copy")).map((p) => [p.id, p]));
  return Promise.all(
    k.parts.map(async (p): Promise<Now> => {
      const cur = here.get(p.id);
      const changed = cur?.hash !== p.hash;
      const rec = k.on[p.id];
      const on = !k.disabled && !changed && (await verifies(s, k, p, tree));
      const why = whyOf(p, {
        changed,
        treeChanged: tree !== (rec?.tree ?? k.hash),
        wasOn: rec !== undefined,
      });
      const now: Now = {
        ...p,
        plugin: k.name,
        folder: cur?.folder ?? at,
        on,
        changed,
        current: cur?.hash ?? "",
        ...(on && rec?.temporary ? { temporary: true as const } : {}),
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
  hash: p.current,
  ...(p.temporary ? { temporary: true as const } : {}),
  ...(p.changed || p.why?.includes("changed since") ? { changed: true as const } : {}),
  ...(p.why ? { why: p.why } : {}),
});

export async function approval(s: Shelf, name: string, part: Kept, tree: string) {
  try {
    return { mark: await s.markOf(name, part, tree), tree };
  } catch (e) {
    const local =
      part.kind === "mcp" &&
      typeof part.server?.command === "string" &&
      !part.server.url &&
      !part.server.headers &&
      !part.server.env;
    if (!(e instanceof KeychainError) || (!local && !["skill", "agent", "hook"].includes(part.kind))) throw e;
    return { mark: await s.markOf(name, part, tree, "temporary"), tree, temporary: true as const };
  }
}
