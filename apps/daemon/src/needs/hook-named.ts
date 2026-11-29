import { normalize } from "node:path";
import type { Item } from "./blocked.js";

/**
 * A hook's own blocked write that ion allows in code, never by the judge reading its command (commit security review,
 * 2026-11-29: a hook's command is text an agent may influence, and a prompt that says "allow what it does" cuts the
 * allow loose from the action). Live sandbox eval, 2026-11-29: your logging hook's append to its log was judged against
 * the agent's `ls` and asked. Only when:
 *
 * - the item is a write to exactly a path the command names literally (absolute, `~/` or `$HOME/`; never relative,
 *   never with `..`, never a pattern or a variable other than HOME);
 * - that path isn't secret or settings: nothing in a dot folder or a dot file anywhere (`~/.ssh`, `~/.aws`,
 *   `~/.gnupg`, shell rc files, `~/.config`, a repo's `.git/hooks`), your keychains, launch agents, or the system's
 *   folders;
 * - and the hook doesn't run worktree code (`onceOnly`), whose script the agent can change.
 *
 * ion's folders and the agents' settings never get here (refused, or risky and asked). Everything else from a hook goes
 * to the judge under its normal rule: does it fit the action.
 */
export function hookNamesWrite(o: { runs: string; onceOnly?: true; home: string }, i: Item): boolean {
  if (o.onceOnly || i.op !== "write" || secret(i.target, o.home)) return false;
  return namedPaths(o.runs, o.home).some((p) => p === i.target || `/private${p}` === i.target);
}

/** The absolute paths a command names literally (its words split on spaces, quotes and shell operators). */
export function namedPaths(runs: string, home: string): string[] {
  const words = runs.split(/[\s'"`;|&<>()]+/).filter(Boolean);
  const out: string[] = [];
  for (const w of words) {
    const p = w.replace(/^(~|\$HOME|\$\{HOME\})(?=\/)/, home);
    if (!p.startsWith("/") || /[$*?[\]{}\\]/.test(p) || p.split("/").includes("..")) continue;
    out.push(normalize(p));
  }
  return out;
}

/** System folders: never a hook's own write, whatever its command says. */
const SYSTEM = ["/etc", "/private/etc", "/System", "/Library", "/usr", "/bin", "/sbin", "/var/root"];

/** Secret or settings: a dot folder or dot file anywhere, your keychains and launch agents, system folders. */
function secret(path: string, home: string): boolean {
  if (SYSTEM.some((s) => path === s || path.startsWith(`${s}/`))) return true;
  if (path.split("/").some((seg) => seg.startsWith("."))) return true;
  const rel = path.startsWith(`${home}/`) ? path.slice(home.length + 1) : "";
  return /^Library\/(Keychains|LaunchAgents|LaunchDaemons|Preferences)(\/|$)/.test(rel);
}
