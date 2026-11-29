import { createHash } from "node:crypto";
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

/** A file's bytes, or null when it isn't there. */
const bytesOf = (file: string): Buffer | null => (existsSync(file) ? readFileSync(file) : null);
const isText = (b: Buffer | null) => b === null || (b.length <= BYTES_MAX && !b.includes(0));

const sizeOf = (b: Buffer) => (b.length < 1024 ? `${b.length} bytes` : `${Math.round(b.length / 1024)} KB`);
const shaOf = (b: Buffer) => createHash("sha256").update(b).digest("hex").slice(0, 7);

/**
 * A file that isn't text (over 256 KB, or a NUL byte) and changed: its size and a short sha on each side, so a change
 * of the same length is still seen (Plan 24 Task 6 review, 2026-11-29: they compared equal and dropped out).
 */
function binaryLine(a: Buffer | null, b: Buffer | null): string {
  if (!a) return `not text, added: ${sizeOf(b!)} · sha ${shaOf(b!)}`;
  if (!b) return `not text, removed: ${sizeOf(a)} · sha ${shaOf(a)}`;
  const size = sizeOf(a) === sizeOf(b) ? sizeOf(a) : `${sizeOf(a)} → ${sizeOf(b)}`;
  return `not text, changed: ${size} · sha ${shaOf(a)} → ${shaOf(b)}`;
}

/** Two versions of a file, byte for byte (null: not there). */
const same = (a: Buffer | null, b: Buffer | null) => (a && b ? a.equals(b) : a === b);

/** A changed file's diff: its lines, or (not text) its size and sha on each side. */
const diffOf = (a: Buffer | null, b: Buffer | null): string =>
  isText(a) && isText(b)
    ? lineDiff(a?.toString("utf8") ?? null, b?.toString("utf8") ?? null)
    : binaryLine(a, b);

/** Each file in scope that differs between the two folders (byte for byte), as a short diff. */
function diffs(was: string, now: string, inScope: (rel: string) => boolean): PartReview["files"] {
  const rels = [...new Set([...filesUnder(was), ...filesUnder(now)])].filter(inScope).sort();
  const out: PartReview["files"] = [];
  for (const rel of rels) {
    const a = bytesOf(join(was, rel));
    const b = bytesOf(join(now, rel));
    if (same(a, b)) continue;
    if (out.length >= FILES_MAX) {
      out.push({ path: "…", diff: "more files changed" });
      break;
    }
    out.push({ path: rel, diff: diffOf(a, b) });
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
    // Nothing to show: said plainly, and turning it on is an explicit choice to do it unseen.
    const note = `ion couldn't fetch ${k.commit.slice(0, 7)} again to compare`;
    return { hash: cur.hash, files: [], newUses, note, unseen: true };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
