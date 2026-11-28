import { createHash } from "node:crypto";
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { UserError } from "../../api/errors.js";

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

/** A hash of everything under `dir` (but `.git`), and of what was left out: a link or a deep folder added counts. */
export const hashTree = (dir: string): string => {
  const skipped: string[] = [];
  const files = filesUnder(dir, skipped);
  return hashFiles(dir, files, skipped.join("\n"));
};
