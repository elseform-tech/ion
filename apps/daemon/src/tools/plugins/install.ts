import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import type { RunSandbox } from "@ion/adapter-kit";
import { UserError } from "../../api/errors.js";
import { checkedTree, fetchAt, type TreeEntry } from "../../workspace/index.js";
import { copyWithoutHooks } from "../plugin-copy.js";
import { manifestNotes, manifestOf } from "./parts.js";
import { scratchOf } from "./paths.js";
import { copyTree, sameAsCommit } from "./tree.js";

/**
 * Installing a plugin into ion's home (Plan 24, research "Pin everything"): its git source fetched at one commit into a
 * scratch folder outside ion's, then written to `<plugins>/<name>/` as two folders: `source` (the plugin as it is,
 * which ion's hooks and servers run from) and `copy` (ion's copy without `hooks/`, which agents get).
 */

export type Fetch = (
  url: string,
  commit: string | undefined,
  dir: string,
  o?: { local?: boolean; sandbox?: RunSandbox },
) => Promise<string>;

/** The fetched commit's tree, checked again (still at its commit, nothing changed or added). */
export type CommitTree = () => Promise<Map<string, TreeEntry>>;

/** The sandbox for one fetch: writable only in its own scratch folder (scan, 2026-11-28); none: ion's default. */
export type SandboxFor = (dir: string) => RunSandbox | undefined;

/** A folder or a file:// URL: git runs in that repo, which may not be pinned (it can be rewritten). */
const isLocal = (url: string): boolean => url.startsWith("/") || url.startsWith("file://");

const NAME = /^[A-Za-z0-9][\w.-]{0,63}$/;

/** `<url>@<sha>` split; an `@` that isn't followed by a SHA stays in the URL (`git@github.com:…`). */
export function parseSource(arg: string): { url: string; commit?: string } {
  const m = /^(.+)@([0-9a-f]{7,40})$/i.exec(arg.trim());
  return m?.[1] && m[2] ? { url: m[1], commit: m[2] } : { url: arg.trim() };
}

/** A git source ion fetches: https, ssh (`git@host:…`, `ssh://`), `file://` or a folder; nothing git could run. */
function checkSource(url: string): void {
  if (url.includes("::") || /[\s\0-\x08\x0e-\x1f]/.test(url) || !wellFormed(url))
    throw new UserError("Give a git URL (https://…, git@host:…) or a folder");
}

/** A host git and ssh take as a host, never as an option (automated scan: `ssh://-oProxyCommand=…`). */
const HOST = /^[A-Za-z0-9][\w.-]*$/;

/** https, ssh and file URLs parsed, with a plain host and no user starting with `-`; `git@host:…`; a folder. */
function wellFormed(url: string): boolean {
  if (url.startsWith("/")) return true;
  const scp = /^git@([^:/]+):/.exec(url);
  if (scp) return HOST.test(scp[1] ?? "");
  if (!/^(https|ssh|file):\/\//.test(url)) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (decodeURIComponent(u.username).startsWith("-")) return false;
  return u.protocol === "file:" ? u.hostname === "" || u.hostname === "localhost" : HOST.test(u.hostname);
}

/** A commit as ion pins it: its full SHA. */
function checkCommit(commit: string | undefined): void {
  if (commit !== undefined && !/^[0-9a-f]{40}$/i.test(commit))
    throw new UserError("A commit is its full SHA (40 hex characters)");
}

/** The source fetched at its commit into a scratch folder; `drop` removes it. */
export async function fetched(
  fetch: Fetch,
  src: { url: string; commit?: string; local?: boolean; plugins: string; sandboxFor?: SandboxFor },
): Promise<{ dir: string; commit: string; drop: () => void; tree: CommitTree }> {
  const { url, commit, local = false } = src;
  checkSource(url);
  if (isLocal(url) && !local) throw new UserError("A folder or file:// source needs --local");
  checkCommit(commit);
  const scratch = scratchOf(src.plugins);
  mkdirSync(scratch, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(scratch, "f-"));
  const drop = () => {
    rmSync(dir, { recursive: true, force: true });
    try {
      rmdirSync(scratch); // only when no other fetch is using it
    } catch {
      // another fetch's folder is in it
    }
  };
  try {
    const sandbox = src.sandboxFor?.(dir);
    const got = await fetch(url, commit, dir, { local, ...(sandbox ? { sandbox } : {}) });
    const tree = () => checkedTree(dir, got, sandbox ? { sandbox } : {});
    return { dir, commit: got, drop, tree };
  } catch (e) {
    drop();
    throw new UserError(e instanceof Error ? e.message : "ion couldn't fetch it");
  }
}

/**
 * The plugin's folder inside the fetched repo (Task 1 review: `--path` through a link copied a folder from outside
 * it): no part of the path may be a link, and its real place must be inside the repo's.
 */
export function folderIn(dir: string, path: string | undefined): string {
  const repo = realpathSync(dir);
  const p = resolve(repo, path ?? ".");
  if (p !== repo && !p.startsWith(`${repo}${sep}`)) throw new UserError(`No folder ${path} there`);
  let at = repo;
  for (const part of relative(repo, p).split(sep).filter(Boolean)) {
    at = join(at, part);
    if (!existsSync(at)) throw new UserError(`No folder ${path} there`);
    if (lstatSync(at).isSymbolicLink())
      throw new UserError(`${path} is a link: ion installs only a real folder`);
  }
  const real = realpathSync(p);
  if ((real !== repo && !real.startsWith(`${repo}${sep}`)) || !statSync(real).isDirectory())
    throw new UserError(`No folder ${path} there`);
  return real;
}

/** Its name: the manifest's, else its folder's. */
function nameOf(root: string): string {
  const named = manifestOf(root).name;
  const name = typeof named === "string" ? named : (root.split(sep).at(-1) ?? "");
  if (!NAME.test(name)) throw new UserError("The plugin's name can't be a folder name");
  // Task 1 review (Minor 2): never one of ion's own files beside the plugins (its list, the list being written).
  if (/^plugins\./i.test(name)) throw new UserError(`ion keeps its own file by that name: ${name}`);
  return name;
}

/**
 * Writes the plugin from the fetched repo into `<plugins>/<name>/` (refused when one of that name is installed: ion
 * never updates one in place). Each file left out is a line in `notes`.
 */
export async function writePlugin(
  plugins: string,
  repo: string,
  path: string | undefined,
  tree: CommitTree,
): Promise<{ name: string; notes: string[] }> {
  const root = folderIn(repo, path);
  const name = nameOf(root);
  const to = join(plugins, name);
  const taken =
    existsSync(plugins) && readdirSync(plugins).some((n) => n.toLowerCase() === name.toLowerCase());
  if (taken) throw new UserError(`${name} is installed: remove it first`);
  const staged = join(plugins, `.new-${randomBytes(6).toString("hex")}`);
  const notes: string[] = [];
  try {
    copyTree(root, join(staged, "source"), notes);
    // What was copied is the commit fetched, checked after the copy (scan, 2026-11-28).
    sameAsCommit(join(staged, "source"), await tree(), relative(realpathSync(repo), root), notes);
    notes.push(...manifestNotes(join(staged, "source")));
    await copyWithoutHooks(join(staged, "source"), join(staged, "copy"), name, notes);
    renameSync(staged, to);
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
  return { name, notes };
}

export { fetchAt as gitFetch };
