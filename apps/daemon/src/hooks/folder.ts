import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { realForms, type RunSandbox, type SandboxAllow } from "@ion/adapter-kit";

/** `p` inside `dir` (or `dir` itself). */
const within = (p: string, dir: string) => {
  const r = relative(dir, p);
  return r === "" || (!r.startsWith("..") && !isAbsolute(r));
};

/**
 * This chat's own worktree, as ion made it, by its real path, for its hooks' sandbox to make writable (security
 * review, 2026-11-28: a chat's agent can swap its worktree folder for a link to your home, or to another chat's
 * worktree): a real folder, not a link, at `<data>/worktrees/<chatId>` once every link above it is followed, holding
 * none of ion's denied folders; null otherwise. The real path is what's used after (re-review, N1: the path given
 * was resolved again later, so a root swapped meanwhile got its link's target).
 */
export function ownWorktree(cwd: string, chatId: string | null, sb: RunSandbox): string | null {
  try {
    const st = lstatSync(cwd);
    if (!chatId || st.isSymbolicLink() || !st.isDirectory()) return null;
    const real = realpathSync.native(cwd);
    if (real !== join(realpathSync.native(sb.dataDir), "worktrees", chatId)) return null;
    return sb.paths.deny.flatMap(realForms).some((d) => within(d, real)) ? null : real;
  } catch {
    return null;
  }
}

/**
 * A hook's sandbox in the chat's worktree, which may run code the agent planted there (automated scan, 2026-11-28):
 * no more than the agent's own run gets. It writes the worktree and a temp folder of its own (TMPDIR), nothing else;
 * reads what the run reads (ion's folders denied). `outside`: it writes as the run does, anywhere but ion's folders and
 * the agents' config: its run is in Full access, or (Linux) you let it out (the user, 2026-11-29). With no worktree (the
 * chat's failed its check), its temp folder only, let out or not. `done` removes the temp folder.
 */
export function worktreeSandbox(
  sb: RunSandbox,
  worktree: string | null,
  outside = false,
  extra?: { tag: string; allow: SandboxAllow[] },
): { sandbox: RunSandbox; tmp: string; done: (lingering?: boolean) => void } {
  const made = join(sb.dataDir, "hook-tmp", randomUUID());
  mkdirSync(made, { recursive: true, mode: 0o700 });
  const tmp = realpathSync.native(made);
  const paths: RunSandbox["paths"] =
    worktree && outside
      ? { ...sb.paths, write: [worktree, tmp] }
      : { ...sb.paths, write: worktree ? [worktree, tmp] : [tmp], writeOnly: true };
  return {
    // Its tag and what you (or whoever approved its call) allowed it after a block (the user, 2026-11-29).
    sandbox: { ...sb, paths: extra ? { ...paths, tag: extra.tag, allow: extra.allow } : paths },
    tmp,
    done: (lingering?: boolean) => removeTemp(tmp, join(sb.dataDir, "hook-tmp"), lingering),
  };
}

/**
 * A hook's temp folder, removed once all the hook started is gone (scan, 2026-11-28): only a folder directly in ion's
 * hook-tmp folder, moved aside first (so nothing writes into it meanwhile), its links removed, never followed.
 */
function removeTemp(tmp: string, base: string, lingering?: boolean): void {
  try {
    const parent = realpathSync.native(dirname(tmp));
    if (parent !== realpathSync.native(base)) return;
    const st = lstatSync(tmp);
    if (st.isSymbolicLink()) return void rmSync(tmp, { force: true });
    if (!st.isDirectory()) return;
    const gone = join(parent, `.gone-${randomUUID()}`);
    renameSync(tmp, gone);
    // Its hook's processes not confirmed gone: only moved aside, for the sweep at ion's start (scan, 2026-11-28).
    if (!lingering) rmSync(gone, { recursive: true, force: true });
  } catch {
    // Left for the next sweep of ion's data folder.
  }
}

/** At ion's start: what's left in its hooks' temp folder (moved aside, or from before a crash) is removed. */
export function sweepHookTemp(dataDir: string): void {
  const base = join(dataDir, "hook-tmp");
  try {
    for (const name of readdirSync(base)) rmSync(join(base, name), { recursive: true, force: true });
  } catch {
    // None yet.
  }
}
