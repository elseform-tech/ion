import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, resolve } from "node:path";
import type { Item } from "./blocked.js";

/**
 * A hook's own blocked write that ion allows in code, never by the judge reading its command (commit security review,
 * 2026-11-29: a hook's command is text an agent may influence, and a prompt that says "allow what it does" cuts the
 * allow loose from the action). Live sandbox eval, 2026-11-29: your logging hook's append to its log was judged against
 * the agent's `ls` and asked. Only when:
 *
 * - the item is a write to exactly a path the command writes to literally: a redirect's target (`>`, `>>`, `2>`,
 *   `&>`), `tee`'s file, the destination of `cp` or `mv`, what `touch` or `mkdir` makes. Absolute, `~/`, `$HOME/`, or
 *   relative to the hook's folder when ion knows it; never a pattern, another variable or `..`; comments and paths only
 *   read don't count (second commit security review, 2026-11-29);
 * - that path isn't secret or settings: nothing in a dot folder or a dot file anywhere (`~/.ssh`, `~/.aws`, `~/.gnupg`,
 *   shell rc files, `~/.config`, a repo's `.git/hooks`), your keychains, launch agents or preferences, or the system's
 *   folders; compared on the real path, in any case (macOS's disk ignores case: `/library/Keychains` is
 *   `/Library/Keychains`);
 * - and the hook doesn't run worktree code (`onceOnly`), whose script the agent can change.
 *
 * ion's folders and the agents' settings never get here (refused, or risky and asked). Everything else from a hook goes
 * to the judge under its normal rule: does it fit the action.
 */
export function hookNamesWrite(
  o: { runs: string; onceOnly?: true; home: string; cwd?: string },
  i: Item,
): boolean {
  if (o.onceOnly || i.op !== "write") return false;
  const target = canonical(i.target);
  if (secret(target, canonical(o.home))) return false;
  return writtenPaths(o.runs, o.home, o.cwd).some((p) => canonical(p) === target);
}

/** A path as the disk sees it: the real path of its deepest existing folder, the rest added; lower-cased (macOS). */
function canonical(p: string): string {
  let dir = normalize(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync.native(dir), ...rest).toLowerCase();
    } catch {
      if (dir === dirname(dir)) return normalize(p).toLowerCase();
      rest.unshift(basename(dir));
      dir = dirname(dir);
    }
  }
}

/** The command without its comments (a `#` that starts a word, to the end of its line). */
const uncommented = (runs: string) => runs.replace(/(^|\s)#[^\n]*/g, "$1");

const unquote = (w: string) => w.replace(/^["']|["']$/g, "");

/** The paths a command writes to literally (see above), as absolute paths. */
export function writtenPaths(runs: string, home: string, cwd?: string): string[] {
  const out: string[] = [];
  for (const seg of uncommented(runs).split(/&&|\|\||[;|\n]/)) {
    for (const m of seg.matchAll(/(?:^|[^<>&\d])(?:\d|&)?>>?\s*([^\s;&|<>]+)/g))
      out.push(unquote(m[1] ?? ""));
    out.push(...commandTargets(seg.replace(/(?:\d|&)?>>?\s*[^\s;&|<>]+/g, " ")));
  }
  return out.flatMap((w) => {
    const p = absolute(w, home, cwd);
    return p ? [p] : [];
  });
}

/** What `tee`, `cp`, `mv`, `touch` and `mkdir` write, in one simple command (its words, flags left out). */
function commandTargets(seg: string): string[] {
  const words = seg.trim().split(/\s+/).map(unquote).filter(Boolean);
  while (words[0] && /^\w+=/.test(words[0])) words.shift();
  const [cmd, ...args] = words;
  const files = args.filter((a) => !a.startsWith("-"));
  if (cmd === "tee" || cmd === "touch" || cmd === "mkdir") return files;
  if ((cmd === "cp" || cmd === "mv") && files.length >= 2) return files.slice(-1);
  return [];
}

/** A word as an absolute path: `~/`, `$HOME/` and (with a folder) relative paths; null for patterns, variables, `..`. */
function absolute(w: string, home: string, cwd?: string): string | null {
  const p = w.replace(/^(~|\$HOME|\$\{HOME\})(?=\/)/, home);
  if (!p || /[$*?[\]{}\\`&]/.test(p) || p.split("/").includes("..")) return null;
  if (isAbsolute(p)) return normalize(p);
  return cwd ? resolve(cwd, p) : null;
}

/** System folders (lower-cased): never a hook's own write, whatever its command says. */
const SYSTEM = [
  "/etc",
  "/private/etc",
  "/system",
  "/library",
  "/usr",
  "/bin",
  "/sbin",
  "/var/root",
  "/private/var/root",
];

/** Secret or settings (both lower-cased): a dot folder or file anywhere, keychains, launch agents, system folders. */
function secret(path: string, home: string): boolean {
  if (SYSTEM.some((s) => path === s || path.startsWith(`${s}/`))) return true;
  if (path.split("/").some((seg) => seg.startsWith("."))) return true;
  const rel = path.startsWith(`${home}/`) ? path.slice(home.length + 1) : "";
  return /^library\/(keychains|launchagents|launchdaemons|preferences)(\/|$)/i.test(rel);
}
