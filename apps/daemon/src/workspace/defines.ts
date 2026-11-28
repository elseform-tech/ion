import { git } from "./git.js";

/** Pathspecs as ion writes them: a plain path, `:(glob)…` or `:(literal)…`; nothing else gets to git. */
const SPEC = /^(:\((glob|literal)\))?[\w@.*/-]+$/;

/**
 * Which of these files the chat changed in its worktree since it left the project: edited, committed or new (Task 3
 * review, 2026-11-28: Auto settles a test or build by rule only while what it runs is as the chat found it). Null when
 * git can't tell (not a checkout, no common history).
 */
export async function definingChanges(worktree: string, specs: string[]): Promise<string[] | null> {
  const safe = specs.filter((s) => SPEC.test(s));
  if (!safe.length) return [];
  const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], worktree);
  if (common.code !== 0) return null;
  // The project's own HEAD, where the chat's branch began (as the chat's diff reads it).
  const head = await git([`--git-dir=${common.stdout.trim()}`, "rev-parse", "HEAD"], worktree);
  const base = head.code === 0 ? await git(["merge-base", "HEAD", head.stdout.trim()], worktree) : null;
  const sha = base?.code === 0 ? base.stdout.trim() : "";
  if (!/^[0-9a-f]{40,64}$/.test(sha)) return null;
  const tracked = await git(["diff", "--no-ext-diff", "--name-only", "-z", sha, "--", ...safe], worktree);
  const fresh = await git(["ls-files", "--others", "--exclude-standard", "-z", "--", ...safe], worktree);
  if (tracked.code !== 0 || fresh.code !== 0) return null;
  const names = `${tracked.stdout}\0${fresh.stdout}`.split("\0").filter(Boolean);
  return [...new Set(names)];
}
