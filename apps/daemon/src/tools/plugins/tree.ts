import { createHash } from "node:crypto";
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { UserError } from "../../api/errors.js";
import type { TreeEntry } from "../../workspace/index.js";

/** The most ion copies of one plugin's file, and of one plugin in all. */
const MAX_FILE = 10 * 1024 * 1024;
const MAX_PLUGIN = 100 * 1024 * 1024;
const MAX_DEPTH = 12;

/**
 * Every regular file under `dir`, as paths relative to it ("/"-separated), sorted; `.git`, links and folders deeper
 * than ion walks are left out, each said in `skipped` (a link could lead outside the plugin).
 */
export function filesUnder(dir: string, skipped: string[] = []): string[] {
  const out: string[] = [];
  const walk = (at: string, depth: number) => {
    for (const n of readdirSync(at).sort()) {
      const p = join(at, n);
      const st = lstatSync(p);
      const rel = relative(dir, p).split(sep).join("/");
      if (st.isSymbolicLink()) skipped.push(`${rel} left out (a link)`);
      else if (st.isDirectory() && n === ".git") continue;
      else if (st.isDirectory() && depth >= MAX_DEPTH) skipped.push(`${rel} left out (too deep)`);
      else if (st.isDirectory()) walk(p, depth + 1);
      else if (st.isFile()) out.push(rel);
    }
  };
  walk(dir, 0);
  return out;
}

/** How much of a walk's budget is spent: entries (files, folders, links) and bytes. */
export type Spent = { files: number; bytes: number };

/**
 * Whether a folder holds at most `max` entries and bytes (every file, folder and link counts; links and `.git` not
 * followed, no deeper than ion walks), adding what it walks to `spent` and stopping as soon as it's over: a catalog's
 * folder is looked at before it's read (Plan 24 Task 6 review and commit security review, 2026-11-29).
 */
export function smallEnough(dir: string, max: Spent, spent: Spent = { files: 0, bytes: 0 }): boolean {
  // Both always charged (commit review, 2026-11-29: a short-circuit skipped the bytes); what's walked stays spent.
  const over = (size: number) => {
    spent.files += 1;
    spent.bytes += size;
    return spent.files > max.files || spent.bytes > max.bytes;
  };
  const walk = (at: string, depth: number): boolean =>
    readdirSync(at).every((n) => {
      const st = lstatSync(join(at, n));
      if (over(st.isFile() ? st.size : 0)) return false;
      const deeper = st.isDirectory() && n !== ".git" && depth < MAX_DEPTH;
      return !deeper || walk(join(at, n), depth + 1);
    });
  // A folder ion can't read or look at is over: nothing is counted from it.
  try {
    return walk(dir, 0);
  } catch {
    return false;
  }
}

/**
 * A cheap stamp of a folder: each file's path, size and times (its change time can't be set back), and what was
 * left out. Not a hash of the contents: it says when to hash again (re-review, 2026-11-28).
 */
export function statTree(dir: string): string {
  const skipped: string[] = [];
  try {
    const files = filesUnder(dir, skipped).map((rel) => {
      const st = lstatSync(join(dir, rel));
      return `${rel}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
    });
    return JSON.stringify([files, skipped]);
  } catch {
    return "unreadable";
  }
}

/** Copies a plugin's folder as it is (hooks too: ion runs them), without `.git` or links, within the caps. */
export function copyTree(from: string, to: string, notes: string[]): void {
  // The folder itself, never a link to one (its parents were checked where it was found).
  if (lstatSync(from).isSymbolicLink()) throw new UserError("The plugin's folder is a link");
  let total = 0;
  for (const rel of filesUnder(from, notes)) {
    const src = join(from, rel);
    const size = lstatSync(src).size;
    total += size;
    if (size > MAX_FILE || total > MAX_PLUGIN) throw new UserError(`The plugin is too big (${rel})`);
    mkdirSync(join(to, rel, ".."), { recursive: true, mode: 0o700 });
    copyFileSync(src, join(to, rel));
  }
}

/** A hash of these files under `dir` (their paths and contents, in order); a missing file counts as missing. */
export function hashFiles(dir: string, rels: string[], extra = ""): string {
  const h = createHash("sha256").update(extra);
  for (const rel of [...rels].sort()) {
    h.update(`\0${rel}\0`);
    try {
      h.update(
        createHash("sha256")
          .update(readFileSync(join(dir, rel)))
          .digest("hex"),
      );
    } catch {
      h.update("missing");
    }
  }
  return h.digest("hex");
}

/** `hashFiles` of bytes in hand (what was read, not what's on disk now): the same hash for the same files. */
export function hashBytes(entries: { rel: string; bytes: Buffer }[], extra = ""): string {
  const h = createHash("sha256").update(extra);
  // The order hashFiles uses (its rels sorted as strings).
  const order = new Map([...entries.map((e) => e.rel)].sort().map((rel, i) => [rel, i]));
  for (const e of [...entries].sort((a, b) => order.get(a.rel)! - order.get(b.rel)!))
    h.update(`\0${e.rel}\0`).update(createHash("sha256").update(e.bytes).digest("hex"));
  return h.digest("hex");
}

/** A hash of everything under `dir` (but `.git`), and of what was left out: a link or a deep folder added counts. */
export const hashTree = (dir: string): string => {
  const skipped: string[] = [];
  const files = filesUnder(dir, skipped);
  return hashFiles(dir, files, skipped.join("\n"));
};

/** A file's git blob hash (sha1, or sha256 for a repo that uses it). */
const blobSha = (bytes: Buffer, alg: "sha1" | "sha256") =>
  createHash(alg).update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

const changedAfterFetch = () => new UserError("The plugin's files changed after it was fetched");

/**
 * The copy at `dir` is the commit's tree under `prefix` (scan, 2026-11-28): every regular file there, with its blob
 * hash, and nothing else; links and submodules aren't copied, nor files in folders noted as too deep.
 */
export function sameAsCommit(
  dir: string,
  tree: Map<string, TreeEntry>,
  prefix: string,
  notes: string[],
): void {
  const base = prefix ? `${prefix.split(sep).join("/")}/` : "";
  const deep = notes.filter((n) => n.endsWith(" left out (too deep)")).map((n) => `${n.slice(0, -20)}/`);
  const want = new Map(
    [...tree]
      .filter(([p, e]) => p.startsWith(base) && (e.mode === "100644" || e.mode === "100755"))
      .map(([p, e]) => [p.slice(base.length), e.sha] as const)
      .filter(([p]) => !deep.some((d) => p.startsWith(d))),
  );
  const have = filesUnder(dir);
  if (have.length !== want.size) throw changedAfterFetch();
  for (const rel of have) {
    const sha = want.get(rel);
    if (!sha || blobSha(readFileSync(join(dir, rel)), sha.length === 64 ? "sha256" : "sha1") !== sha)
      throw changedAfterFetch();
  }
}
