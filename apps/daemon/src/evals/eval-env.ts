import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join } from "node:path";

/** What the live evals share (ions.test.ts, handoff.test.ts): waiting, PATH without other agents, your setup kept out. */

export async function until<T>(f: () => T | undefined | false, ms: number): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 300));
  }
}
export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Read one small regular file from an already verified worktree, without following a substitution. */
export function readWorkerArtifact(worktree: string, name: string): string {
  if (!name || basename(name) !== name) throw new Error("Expected a file name");
  const file = openSync(
    join(worktree, name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(file);
    if (!stat.isFile() || stat.size > 1024) throw new Error("Expected a small regular file");
    const bytes = Buffer.alloc(1025);
    const n = readSync(file, bytes, 0, bytes.length, 0);
    if (n !== stat.size) throw new Error("The file changed while it was read");
    return bytes.toString("utf8", 0, n);
  } finally {
    closeSync(file);
  }
}

/** A folder's names, or none when it's gone or can't be read. */
function listed(dir: string): string[] {
  try {
    return existsSync(dir) ? readdirSync(dir) : [];
  } catch {
    return [];
  }
}

/**
 * PATH without these agents' binaries: a folder holding one of them is swapped for a folder of links to everything
 * else in it.
 */
export function pathWithout(root: string, blocked: string[]): string {
  return (process.env.PATH ?? "")
    .split(delimiter)
    .map((dir, i) => {
      const names = listed(dir);
      if (!names.some((n) => blocked.includes(n))) return dir;
      const shim = join(root, "path", String(i));
      mkdirSync(shim, { recursive: true });
      for (const n of names.filter((x) => !blocked.includes(x))) symlinkSync(join(dir, n), join(shim, n));
      return shim;
    })
    .join(delimiter);
}

/**
 * Keeps your agents' own setups out of the eval (coordinator's review, 2026-11-23: an eval's ion chief called
 * greptile__get_me, from the user's own setup, with a made-up project's name). HOME, and ion's view of your agents'
 * configs (ION_AGENTS_HOME), become an empty folder: no agent loads your Claude Code or Cursor servers, skills or
 * plugins. Grok's folder holds its sign-in (a refresh token: a copy could outlive or spoil yours), so GROK_HOME stays
 * at yours, and opencode's sign-in stays in your data folder; what Grok's own config.toml loads (its servers and
 * plugins) can't be switched off, and the scoring's "outside tool" check fails a case that uses any. Claude Code's
 * sign-in needs your HOME: with Claude under test, HOME stays. Returns how to put everything back.
 */
export function isolate(dir: string, keepHome: boolean): () => void {
  const was = { HOME: process.env.HOME, ION_AGENTS_HOME: process.env.ION_AGENTS_HOME };
  const real = homedir();
  const empty = join(dir, "agents-home");
  mkdirSync(empty, { recursive: true });
  process.env.GROK_HOME ??= join(real, ".grok");
  process.env.XDG_DATA_HOME ??= join(real, ".local", "share");
  process.env.ION_AGENTS_HOME = empty;
  if (!keepHome) process.env.HOME = empty;
  return () => {
    for (const [k, v] of Object.entries(was))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  };
}
