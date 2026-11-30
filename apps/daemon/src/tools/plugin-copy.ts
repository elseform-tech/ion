import { closeSync, fstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isMap, isScalar, parseDocument, Scalar, stringify, visit } from "yaml";
import { openNoBlock } from "./read-file.js";

/**
 * ion's copy of a Claude Code plugin, built from a whitelist (the user, 2026-11-21: hooks stay ion's; automated reviews,
 * 2026-11-21): for each component (skills, agents, commands), its folders (the default one, whatever its case, and any
 * the manifest names) are walked by ion and written into the default layout; every markdown file is written anew with
 * its front matter parsed as YAML and any top-level `hooks` key dropped; other files are copied from inside the plugin
 * only; the manifest keeps only its name, version and description. Nothing else is carried. Each thing left out is one
 * plain line in `lines`.
 */

const KINDS = ["skills", "agents", "commands"] as const;
/** Folders below a component's folder ion walks (skills/<skill>/<folder>/<folder>); deeper is left out. */
const MAX_DEPTH = 3;
const MARKDOWN = /\.(md|markdown)$/i;

/** `copied`: bytes copied so far, against the plugin's cap. */
type Walk = { root: string; name: string; lines: string[]; copied: number };

/** A path's real place when it's inside the plugin (links followed), else null. */
function inside(root: string, path: string): string | null {
  try {
    const real = realpathSync(path);
    return real === root || real.startsWith(`${root}${sep}`) ? real : null;
  } catch {
    return null;
  }
}

/** The front matter's text and the rest; "none" when the file has none; null when it starts one ion can't delimit. */
function split(md: string): { yaml: string; rest: string } | "none" | null {
  const lines = md.replace(/^﻿/, "").split("\n");
  const first = lines[0]?.trimEnd() ?? "";
  if (!first.startsWith("---")) return "none";
  // "--- x" could be front matter to another reader: not guessed at.
  if (first !== "---") return null;
  const end = lines.findIndex((l, i) => i > 0 && (l.trimEnd() === "---" || l.trimEnd() === "..."));
  if (end < 0) return null;
  const yaml = lines.slice(1, end).map((l) => l.replace(/\r$/, ""));
  return { yaml: yaml.join("\n"), rest: lines.slice(end + 1).join("\n") };
}

/**
 * Front matter as data, or null when ion won't read it: a parse error, not a mapping, a key that isn't a plain scalar,
 * a merge key, or any anchor or alias (each could bring hooks back after they're dropped).
 */
function frontMatter(text: string): Record<string, unknown> | null {
  const doc = parseDocument(text);
  if (doc.errors.length) return null;
  if (doc.contents === null) return {};
  if (!isMap(doc.contents)) return null;
  let tricky = false;
  visit(doc, {
    Alias: () => {
      tricky = true;
      return visit.BREAK;
    },
    Node: (_k, n) => {
      if ((n as { anchor?: string }).anchor) tricky = true;
    },
  });
  const plainKeys = doc.contents.items.every(
    (p) => isScalar(p.key) && p.key.type === Scalar.PLAIN && p.key.value !== "<<",
  );
  if (tricky || !plainKeys) return null;
  const data = doc.toJS() as unknown;
  return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
}

/** A top-level key and the rest of its line. */
const LINE_KEY = /^([A-Za-z][\w-]*):(?:[ \t](.*))?$/;

/**
 * Front matter strict YAML refuses but Claude Code reads (Plan 27 live check, 2026-11-30: silent-failure-hunter's
 * description holds ": "): only when every line is one plain key, each once, its value the rest of the line as plain
 * text. Anything else (an indented line, a key twice, a value YAML reads otherwise) is still null.
 */
function lineKeys(text: string): Record<string, string> | null {
  const data: Record<string, string> = {};
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const m = LINE_KEY.exec(line);
    const value = (m?.[2] ?? "").trim();
    // A value YAML would read as something else (a list, a map, an anchor, a tag, a block, a quote) isn't guessed at.
    if (!m || Object.hasOwn(data, m[1]!) || /^[[{&*!|>'"%@`]/.test(value)) return null;
    data[m[1]!] = value;
  }
  return data;
}

/** A markdown file written anew without any top-level `hooks`; null when its front matter can't be read. */
function withoutHooksKey(md: string): string | null {
  const fm = split(md);
  if (fm === "none") return md.replace(/^﻿/, "");
  if (!fm) return null;
  const data = frontMatter(fm.yaml) ?? (parseDocument(fm.yaml).errors.length ? lineKeys(fm.yaml) : null);
  if (!data) return null;
  const kept = Object.entries(data).filter(([k]) => k.toLowerCase() !== "hooks");
  return `---\n${kept.length ? stringify(Object.fromEntries(kept)) : ""}---\n${fm.rest}`;
}

/** Copies one entry of a component's folder into ion's copy: folders walked, markdown written anew, files copied. */
async function walk(w: Walk, src: string, dst: string, depth: number): Promise<void> {
  const rel = relative(w.root, src) || src;
  const say = (why: string) => {
    w.lines.push(`${w.name}: ${rel} left out (${why})`);
  };
  const real = inside(w.root, src);
  if (!real) return say("it links outside the plugin");
  // What it is and what it holds, through one open file (CodeQL, PR #25: no stat by path, then a read by path),
  // opened without blocking on a pipe; only folders and regular files, within the caps (automated review, 2026-11-22).
  const got = contentOf(real, w);
  if (got === "dir") {
    if (depth > MAX_DEPTH) return say("too deep");
    await mkdir(dst, { recursive: true, mode: 0o700 });
    for (const n of await readdir(real)) await walk(w, join(src, n), join(dst, n), depth + 1);
    return;
  }
  if (got === "too big") return say("too big");
  if (!got) return;
  await mkdir(dirname(dst), { recursive: true, mode: 0o700 });
  // Its own bits kept (a skill's script stays runnable), never more than yours.
  if (!MARKDOWN.test(src)) return writeFile(dst, got.bytes, { mode: got.mode & 0o700 });
  const text = withoutHooksKey(got.bytes.toString("utf8"));
  if (text === null) return say("its front matter can't be read");
  await writeFile(dst, text, { mode: 0o600 });
}

/** The most ion copies of one file, and of one plugin in all. */
const MAX_FILE = 5 * 1024 * 1024;
const MAX_PLUGIN = 50 * 1024 * 1024;

/**
 * A path (already resolved inside the plugin) opened once, without blocking on a pipe: "dir" for a folder, a regular
 * file's bytes and mode, "too big" past a cap (counted against the plugin's), or null (anything else; can't open).
 */
function contentOf(path: string, w: Walk): "dir" | "too big" | { bytes: Buffer; mode: number } | null {
  const fd = openNoBlock(path);
  if (fd === null) return null;
  try {
    const st = fstatSync(fd);
    if (st.isDirectory()) return "dir";
    if (!st.isFile()) return null;
    if (st.size > MAX_FILE || w.copied + st.size > MAX_PLUGIN) return "too big";
    w.copied += st.size;
    return { bytes: readFileSync(fd), mode: st.mode };
  } finally {
    closeSync(fd);
  }
}

/** The plugin's manifest (any case of its folder and file), or an empty one. */
function manifestOf(root: string): Record<string, unknown> {
  const find = (dir: string, name: string) => readdirSync(dir).find((n) => n.toLowerCase() === name) ?? null;
  try {
    const folder = find(root, ".claude-plugin");
    const file = folder && find(join(root, folder), "plugin.json");
    if (!folder || !file) return {};
    const m = JSON.parse(readFileSync(join(root, folder, file), "utf8")) as unknown;
    return m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A component's folders: the default one (whatever its case) and any the manifest names, inside the plugin. */
function foldersOf(root: string, manifest: Record<string, unknown>, kind: string): string[] {
  const named = manifest[kind];
  const given = (Array.isArray(named) ? named : [named]).filter((p): p is string => typeof p === "string");
  const defaults = readdirSync(root)
    .filter((n) => n.toLowerCase() === kind)
    .map((n) => join(root, n));
  return [...new Set([...defaults, ...given.map((p) => resolve(root, p))])];
}

/** Where a component entry goes: a folder becomes the kind's folder; a file goes inside it, by its own name. */
function targetOf(src: string, kindDir: string): string {
  try {
    return statSync(src).isDirectory() ? kindDir : join(kindDir, basename(src));
  } catch {
    return kindDir; // walk says why it's left out
  }
}

/** Writes ion's copy of the plugin at `from` to `to` (see above). */
export async function copyWithoutHooks(
  from: string,
  to: string,
  name: string,
  lines: string[],
): Promise<void> {
  const root = realpathSync(from);
  const manifest = manifestOf(root);
  await mkdir(join(to, ".claude-plugin"), { recursive: true, mode: 0o700 });
  const w: Walk = { root, name, lines, copied: 0 };
  for (const kind of KINDS)
    for (const folder of foldersOf(root, manifest, kind))
      await walk(w, folder, targetOf(folder, join(to, kind)), 0);
  const kept = Object.fromEntries(
    ["name", "version", "description"]
      .filter((k) => typeof manifest[k] === "string")
      .map((k) => [k, manifest[k]]),
  );
  await writeFile(join(to, ".claude-plugin", "plugin.json"), JSON.stringify(kept), { mode: 0o600 });
}
