import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { type CatalogEntry, type PluginCatalog, stripControl } from "@ion/schema";
import { UserError } from "../../api/errors.js";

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

/** A folder of this repo, at the same commit. */
function hereOf(rel: string, here: Here): Source | null {
  const path = folderOf(rel, here.root);
  if (path === null) return null;
  return { source: here.url, commit: here.commit, ...(path && path !== "." ? { path } : {}) };
}

/** One entry's source: this repo's folder at `commit`, or another repo (pinned when the entry names a SHA). */
function sourceOf(s: unknown, here: Here): Source | null {
  if (typeof s === "string") return hereOf(s, here);
  if (!isObj(s)) return null;
  const where = clip(s.repo, 300) || clip(s.url, 300);
  if (!where) return { source: `${clip(s.source, 40)} ${clip(s.package, 200)}`.trim() };
  const sha = clip(s.sha, 40);
  const path = clip(s.path, 300);
  return { source: gitUrl(where), ...(SHA.test(sha) ? { commit: sha } : {}), ...(path ? { path } : {}) };
}

/** The marketplace in the repo fetched to `dir` at `commit`. */
export function readCatalog(dir: string, url: string, commit: string): PluginCatalog {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(dir, ".claude-plugin", "marketplace.json"), "utf8"));
  } catch {
    throw new UserError("No marketplace there (.claude-plugin/marketplace.json)");
  }
  if (!isObj(raw)) throw new UserError("Its marketplace.json can't be read");
  const root = clip(isObj(raw.metadata) ? raw.metadata.pluginRoot : "", 300) || ".";
  const here = { url, commit, root };
  const plugins = (Array.isArray(raw.plugins) ? raw.plugins : [])
    .filter(isObj)
    .flatMap((p): CatalogEntry[] => {
      const name = clip(p.name, 64);
      const source = sourceOf(p.source, here);
      if (!name || !source) return [];
      const description = clip(p.description, 300);
      return [{ name, ...(description ? { description } : {}), ...source }];
    });
  return { name: clip(raw.name, 64) || "marketplace", commit, plugins };
}
