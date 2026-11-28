import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { PartReview } from "@ion/schema";
import { UserError } from "../../api/errors.js";
import { type AddOpts, staged } from "./add.js";
import { lineDiff } from "./diff.js";
import { readParts } from "./parts.js";
import { scratchOf } from "./paths.js";
import type { KeptPlugin, Shelf } from "./shelf.js";
import { filesUnder } from "./tree.js";

/**
 * Review for a changed part (the user, 2026-11-28: "Changed — review" opens a short diff of the part's changed files and
 * any new uses, then "Turn on as it is now"): the part's files in ion's home against the commit you installed, fetched
 * again into a scratch folder. Only read; turning it on is `plugins.setPart` with the hash shown here.
 */

/** The most files one review shows. */
const FILES_MAX = 20;
const BYTES_MAX = 256 * 1024;

/** The files a part is made of, relative to the plugin: a skill's folder, a command's or subagent's file; else all. */
function scopeOf(id: string): (rel: string) => boolean {
  const [kind, ...rest] = id.split(":");
  const name = rest.join("/");
  if (kind === "skill") return (rel) => rel.startsWith(`skills/${name}/`);
  if (kind === "command" || kind === "agent") return (rel) => rel === `${kind}s/${name}.md`;
  // A hook or a server can read any file of its plugin: its hash covers them all.
  return () => true;
}

const textOf = (file: string): string | null => {
  if (!existsSync(file)) return null;
  const b = readFileSync(file);
  return b.length > BYTES_MAX || b.includes(0) ? `(${b.length} bytes, not text)` : b.toString("utf8");
};

/** Each file in scope that differs between the two folders, as a short diff. */
function diffs(was: string, now: string, inScope: (rel: string) => boolean): PartReview["files"] {
  const rels = [...new Set([...filesUnder(was), ...filesUnder(now)])].filter(inScope).sort();
  const out: PartReview["files"] = [];
  for (const rel of rels) {
    const a = textOf(join(was, rel));
    const b = textOf(join(now, rel));
    if (a === b) continue;
    if (out.length >= FILES_MAX) {
      out.push({ path: "…", diff: "more files changed" });
      break;
    }
    out.push({ path: rel, diff: lineDiff(a, b) });
  }
  return out;
}

export async function reviewPart(s: Shelf, o: AddOpts, k: KeptPlugin, partId: string): Promise<PartReview> {
  const was = k.parts.find((p) => p.id === partId);
  if (!was) throw new UserError(`${k.name} has no part ${partId}`);
  const at = s.folderOf(k.name);
  const cur = readParts(join(at, "source"), join(at, "copy")).find((p) => p.id === partId);
  if (!cur) throw new UserError(`${partId} is gone from ${k.name}'s files`);
  const newUses = cur.uses.filter((u) => !was.uses.includes(u));
  mkdirSync(scratchOf(o.dir), { recursive: true, mode: 0o700 });
  const tmp = mkdtempSync(join(scratchOf(o.dir), "r-"));
  try {
    const src = { source: k.source, commit: k.commit, ...(k.path ? { path: k.path } : {}) };
    const got = await staged(o, tmp, { ...src, ...(k.local ? { local: true } : {}) });
    const files = diffs(join(tmp, got.name, "source"), join(at, "source"), scopeOf(partId));
    return { hash: cur.hash, files, newUses };
  } catch {
    const note = `ion couldn't fetch ${k.commit.slice(0, 7)} again to compare`;
    return { hash: cur.hash, files: [], newUses, note };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
