import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { type CatalogEntry, type PluginCatalog, type PluginPartKind, stripControl } from "@ion/schema";
import { UserError } from "../../api/errors.js";
import { folderIn } from "./install.js";
import { readParts } from "./parts.js";
import { smallEnough, type Spent } from "./tree.js";

/**
 * A Claude marketplace (`.claude-plugin/marketplace.json`) read as a catalog only (research, 2026-11-28: "a list of
 * sources: ion can show it and install from it, pinned to a commit, but never auto-update or install everything in
 * it"). Each plugin's source as `plugins.add` takes it: a folder of this repo at the same commit, or another repo.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** Marketplace text, shown as data: no control characters, at most `n` characters. */
const clip = (v: unknown, n: number) => (typeof v === "string" ? stripControl(v).trim().slice(0, n) : "");
/** Only a full SHA pins (a short one is left out: the entry then installs at its tip, pinned then). */
const SHA = /^[0-9a-f]{40}$/i;

/** "owner/repo" as GitHub's URL; anything else as written. */
const gitUrl = (v: string) => (/^[\w.-]+\/[\w.-]+$/.test(v) ? `https://github.com/${v}.git` : v);

/** A folder of this repo: relative, inside it, "/"-separated. */
function folderOf(rel: string, root: string): string | null {
  const p = posix.normalize(posix.join(root, rel.replace(/^\.\//, "")));
  return p.startsWith("..") || posix.isAbsolute(p) ? null : p.replace(/\/$/, "");
}

type Here = { url: string; commit: string; root: string };
type Source = Omit<CatalogEntry, "name" | "description">;

/** A folder of this repo, at the same commit; or why it's left out. */
function hereOf(rel: string, here: Here): Source | string {
  const path = folderOf(rel, here.root);
  if (path === null) return "its folder is outside the repo";
  return { source: here.url, commit: here.commit, ...(path && path !== "." ? { path } : {}) };
}

/**
 * One entry's source: this repo's folder at `commit`, or another repo, pinned when the entry names a full SHA; or why
 * it's left out. A pin that isn't a full SHA is never dropped to install the tip unpinned (automated scan: fail-open).
 */
function sourceOf(s: unknown, here: Here): Source | string {
  if (typeof s === "string") return hereOf(s, here);
  if (!isObj(s)) return "its source can't be read";
  const where = clip(s.repo, 300) || clip(s.url, 300);
  if (!where) return { source: `${clip(s.source, 40)} ${clip(s.package, 200)}`.trim() };
  const declared = s.sha ?? s.commit;
  const pin = clip(declared, 64);
  if (declared !== undefined && !SHA.test(pin)) return `its pin ${pin} isn't a commit's full SHA`;
  const path = clip(s.path, 300);
  return { source: gitUrl(where), ...(pin ? { commit: pin.toLowerCase() } : {}), ...(path ? { path } : {}) };
}

/** Its category and keywords, where the marketplace gives them (Discover's filter). */
function tagsOf(p: Obj): Pick<CatalogEntry, "category" | "keywords"> {
  const category = clip(p.category, 40).toLowerCase();
  const given = Array.isArray(p.keywords) ? p.keywords : p.tags;
  const words = (Array.isArray(given) ? given : [])
    .map((k) => clip(k, 40).toLowerCase())
    .filter(Boolean)
    .slice(0, 12);
  return { ...(category ? { category } : {}), ...(words.length ? { keywords: words } : {}) };
}

/** The most ion walks to count parts: one entry's folder, and all of a catalog's together; and the entries it reads. */
type Caps = { entry: Spent; all: Spent };
const CAPS: Caps = {
  entry: { files: 2000, bytes: 50 * 1024 * 1024 },
  all: { files: 50_000, bytes: 200 * 1024 * 1024 },
};
const ENTRIES_MAX = 500;

/** One catalog read's counting: its caps, what's spent of the shared budget, and each folder's counts once. */
type Counting = { caps: Caps; spent: Spent; seen: Map<string, Pick<CatalogEntry, "counts">> };

/**
 * A folder's counts, walked within its own cap and what's left of the catalog's (checked before, never after: the
 * whole read walks no more than the catalog's budget); what the walk spent is charged, however it ended.
 */
function walkedCounts(at: string, c: Counting): Pick<CatalogEntry, "counts"> {
  const left = (k: keyof Spent) => Math.min(c.caps.entry[k], c.caps.all[k] - c.spent[k]);
  const max = { files: left("files"), bytes: left("bytes") };
  if (max.files <= 0 || max.bytes <= 0) return {};
  const mine: Spent = { files: 0, bytes: 0 };
  try {
    if (!smallEnough(at, max, mine)) return {};
  } finally {
    c.spent.files += mine.files;
    c.spent.bytes += mine.bytes;
  }
  const counts: Partial<Record<PluginPartKind, number>> = {};
  for (const p of readParts(at, at)) counts[p.kind] = (counts[p.kind] ?? 0) + 1;
  return Object.keys(counts).length ? { counts } : {};
}

/**
 * Its parts by kind, read from its folder when that's in this repo (nothing is run). The folder must be a real one
 * inside the fetched repo (no `..`, nothing absolute, no link on the way: install's rules) and fit both its own cap and
 * what's left of the catalog's; each folder is read once. Else no counts (Plan 24 Task 6 review and commit security
 * review, 2026-11-29: a hostile catalog could make ion walk folders outside it, or the same one over and over).
 */
function countsOf(dir: string, s: Source, url: string, c: Counting): Pick<CatalogEntry, "counts"> {
  if (s.source !== url) return {};
  try {
    const at = folderIn(dir, s.path);
    const known = c.seen.get(at);
    if (known) return known;
    // Refused too is kept: a folder is walked once, however many entries name it (commit review, 2026-11-29).
    c.seen.set(at, {});
    const got = walkedCounts(at, c);
    c.seen.set(at, got);
    return got;
  } catch {
    return {};
  }
}

/** The marketplace in the repo fetched to `dir` at `commit`; each entry left out is a line in `notes`. */
/** `o.spent`: what counting walked, in all (tests read it). */
export function readCatalog(
  dir: string,
  url: string,
  commit: string,
  o: { caps?: Caps; spent?: Spent } = {},
): PluginCatalog {
  const caps = o.caps ?? CAPS;
  const spent = o.spent ?? { files: 0, bytes: 0 };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(dir, ".claude-plugin", "marketplace.json"), "utf8"));
  } catch {
    throw new UserError("No marketplace there (.claude-plugin/marketplace.json)");
  }
  if (!isObj(raw)) throw new UserError("Its marketplace.json can't be read");
  const root = clip(isObj(raw.metadata) ? raw.metadata.pluginRoot : "", 300) || ".";
  const here = { url, commit, root };
  const notes: string[] = [];
  const counting: Counting = { caps, spent, seen: new Map() };
  const all = (Array.isArray(raw.plugins) ? raw.plugins : []).filter(isObj);
  if (all.length > ENTRIES_MAX)
    notes.push(`${all.length - ENTRIES_MAX} more plugins left out: ion reads the first ${ENTRIES_MAX}`);
  const plugins = all.slice(0, ENTRIES_MAX).flatMap((p): CatalogEntry[] => {
    const name = clip(p.name, 64);
    if (!name) return [];
    const source = sourceOf(p.source, here);
    if (typeof source === "string") {
      notes.push(`${name} left out: ${source}`);
      return [];
    }
    const description = clip(p.description, 300);
    return [
      {
        name,
        ...(description ? { description } : {}),
        ...source,
        ...tagsOf(p),
        ...countsOf(dir, source, url, counting),
      },
    ];
  });
  return { name: clip(raw.name, 64) || "marketplace", commit, plugins, ...(notes.length ? { notes } : {}) };
}
