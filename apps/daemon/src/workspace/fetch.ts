import { git } from "./git.js";

/**
 * Fetches a git source into an empty folder at one commit (Plan 24: plugins are pinned): a full SHA in one shallow
 * fetch; a short one from the whole history; none, the default branch's tip, pinned now. ion's git runs as always (no
 * shell, no prompt, hooks and fsmonitor off, no global config), with ssh never asking and git's `ext::` transport off.
 * Returns the full SHA checked out.
 */
export async function fetchAt(url: string, commit: string | undefined, dir: string): Promise<string> {
  const safe = ["-c", "protocol.ext.allow=never", "-c", "core.sshCommand=ssh -o BatchMode=yes"];
  const run = async (args: string[], what: string) => {
    const r = await git([...safe, ...args], dir);
    if (r.code !== 0) throw new Error(`${what}: ${r.stderr.trim().split("\n").at(-1) ?? ""}`.trim());
    return r.stdout.trim();
  };
  await run(["init", "-q"], "git init failed");
  const full = commit !== undefined && /^[0-9a-f]{40}$/i.test(commit);
  if (commit === undefined || full) {
    await run(["fetch", "-q", "--depth", "1", "--no-tags", url, commit ?? "HEAD"], "ion couldn't fetch it");
    await run(["checkout", "-q", "FETCH_HEAD"], "ion couldn't check it out");
  } else {
    await run(
      ["fetch", "-q", "--no-tags", url, "+refs/heads/*:refs/remotes/source/*"],
      "ion couldn't fetch it",
    );
    await run(["checkout", "-q", `${commit}^{commit}`], `No commit ${commit} there`);
  }
  const got = (await run(["rev-parse", "HEAD"], "ion couldn't read the commit")).toLowerCase();
  // What was checked out is the commit asked for (Task 1 review, Minor 4).
  if (commit !== undefined && !got.startsWith(commit.toLowerCase()))
    throw new Error(`git checked out ${got.slice(0, 12)}, not ${commit}`);
  return got;
}
