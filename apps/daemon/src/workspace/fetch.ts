import type { RunSandbox } from "@ion/adapter-kit";
import { git } from "./git.js";

/** The most a plugin's fetch may bring (git's packs and loose objects), in KiB. */
const MAX_FETCH_KIB = 200 * 1024;

/** git's objects in the folder, in KiB (`count-objects -v`: `size` loose, `size-pack` packed). */
const kibOf = (out: string) =>
  [...out.matchAll(/^(size|size-pack): (\d+)$/gm)].reduce((n, m) => n + Number(m[2]), 0);

/** The files of a tree, in KiB (`ls-tree -l -r`: "<mode> blob <sha> <size>\t<path>"; links and submodules count 0). */
const kibOfTree = (out: string) =>
  [...out.matchAll(/^\d+ blob [0-9a-f]+ +(\d+)\t/gm)].reduce((n, m) => n + Number(m[1]), 0) / 1024;

/**
 * Fetches a git source into an empty folder at one commit (Plan 24: plugins are pinned): a full SHA in one shallow
 * fetch (a short one is refused); none, the default branch's tip, pinned now. ion's git runs as always (no
 * shell, no prompt, hooks and fsmonitor off, no global config), with ssh never asking and git's `ext::` transport off.
 * Returns the full SHA checked out.
 */
export async function fetchAt(
  url: string,
  commit: string | undefined,
  dir: string,
  o: { maxKiB?: number; local?: boolean; sandbox?: RunSandbox } = {},
): Promise<string> {
  // Only https and ssh; a folder or file:// only when you said --local (Task 1 review, Minor 9; automated scan).
  const safe = [
    ...["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.ssh.allow=always"],
    ...(o.local ? ["-c", "protocol.file.allow=always"] : []),
    ...["-c", "protocol.ext.allow=never", "-c", "core.sshCommand=ssh -o BatchMode=yes"],
  ];
  const run = async (args: string[], what: string) => {
    // In this fetch's own sandbox (writable only in `dir`), never the one ion's other git shares (scan, 2026-11-28).
    const r = await git([...safe, ...args], dir, o.sandbox ? { box: o.sandbox } : {});
    if (r.code !== 0) throw new Error(`${what}: ${r.stderr.trim().split("\n").at(-1) ?? ""}`.trim());
    return r.stdout.trim();
  };
  // Only a full SHA pins (automated scan #3: a short one was matched by its prefix).
  if (commit !== undefined && !/^[0-9a-f]{40}$/i.test(commit))
    throw new Error("A pin is a commit's full SHA (40 hex)");
  await run(["init", "-q"], "git init failed");
  await run(["fetch", "-q", "--depth", "1", "--no-tags", url, commit ?? "HEAD"], "ion couldn't fetch it");
  // Over its size: refused before anything is read from it (Task 1 review, Minor 5).
  const kib = kibOf(await run(["count-objects", "-v"], "ion couldn't measure it"));
  if (kib > (o.maxKiB ?? MAX_FETCH_KIB)) throw new Error(`It's too big (${Math.ceil(kib / 1024)} MB)`);
  // What its files unpack to, from the tree before anything is written (re-review, Minor 5: a small pack can unpack
  // huge).
  const files = kibOfTree(await run(["ls-tree", "-l", "-r", "FETCH_HEAD"], "ion couldn't read its files"));
  if (files > (o.maxKiB ?? MAX_FETCH_KIB))
    throw new Error(`It's too big (${Math.ceil(files / 1024)} MB of files)`);
  await run(["checkout", "-q", "FETCH_HEAD"], "ion couldn't check it out");
  const got = (await run(["rev-parse", "HEAD"], "ion couldn't read the commit")).toLowerCase();
  // What was checked out is the commit asked for (Task 1 review, Minor 4).
  if (commit !== undefined && got !== commit.toLowerCase())
    throw new Error(`git checked out ${got.slice(0, 12)}, not ${commit}`);
  return got;
}

/** A file in a commit's tree: its mode (100644, 100755, 120000 a link, 160000 a submodule) and its blob's hash. */
export type TreeEntry = { mode: string; sha: string };

/**
 * The checkout fetched to `dir`, checked again just before ion trusts its copy (scan, 2026-11-28): still at `commit`,
 * nothing in it changed, added or ignored since; returns the commit's tree, by path, to compare the copy with.
 */
export async function checkedTree(
  dir: string,
  commit: string,
  o: { sandbox?: RunSandbox } = {},
): Promise<Map<string, TreeEntry>> {
  const run = async (args: string[]) => {
    const r = await git(["-c", "core.quotePath=false", ...args], dir, o.sandbox ? { box: o.sandbox } : {});
    if (r.code !== 0) throw new Error("The plugin's files changed after it was fetched");
    return r.stdout;
  };
  const changed = () => new Error("The plugin's files changed after it was fetched");
  if ((await run(["rev-parse", "HEAD"])).trim().toLowerCase() !== commit.toLowerCase()) throw changed();
  if ((await run(["status", "--porcelain", "--untracked-files=all", "--ignored"])).trim()) throw changed();
  const tree = new Map<string, TreeEntry>();
  for (const line of (await run(["ls-tree", "-r", "-z", "--full-tree", "HEAD"]))
    .split("\0")
    .filter(Boolean)) {
    const m = /^(\d+) \w+ ([0-9a-f]+)\t(.+)$/s.exec(line);
    if (m?.[1] && m[2] && m[3]) tree.set(m[3], { mode: m[1], sha: m[2] });
  }
  return tree;
}
