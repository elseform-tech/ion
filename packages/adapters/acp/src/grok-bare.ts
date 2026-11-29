import { closeSync, constants, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SandboxPaths } from "@ion/adapter-kit";
import { type GateEnv, grokGateEnv } from "./gate.js";

/** Grok's folder: `$GROK_HOME`, else `~/.grok`. */
export const grokHome = () => process.env.GROK_HOME ?? join(homedir(), ".grok");

/** Writes `text` to `file` fresh: whatever is in its place goes, and the new file is made, never opened through a link. */
export function writeFresh(file: string, text: string): void {
  rmSync(file, { force: true });
  const fd = openSync(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

/** The tools whose folders Grok reads besides its own, and what of theirs. */
const OTHERS = ["CLAUDE", "CURSOR", "CODEX"];
const THEIRS = ["SKILLS", "RULES", "AGENTS", "MCPS", "HOOKS"];

/**
 * Grok for ion's judge, in a home of its own under `dir` (Plan 22 Task 3, 2026-11-28; Grok 1.0.92): your ~/.grok
 * skills, plugins, hooks and servers, and what it reads from Claude Code, Cursor and Codex, were ~12k of a judge call's
 * ~16k tokens, and none is any use to the judge. Its sign-in file stays yours (GROK_AUTH_PATH), so nothing signs in or
 * out; its bundled skills and subagents are off by its own config there.
 */
export function grokBareEnv(dir: string): Record<string, string> {
  const home = join(dir, "home");
  const env = grokOwnHome(
    home,
    `[skills]\nignore = [${JSON.stringify(join(home, "bundled"))}]\n\n[subagents]\nenabled = false\n`,
  );
  return { ...env, GROK_SUBAGENTS: "0" };
}

/** Grok in a home of its own, its config there written fresh: only your sign-in file is yours. */
function grokOwnHome(home: string, config: string): Record<string, string> {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFresh(join(home, "config.toml"), config);
  const off = OTHERS.flatMap((k) => THEIRS.map((t) => [`GROK_${k}_${t}_ENABLED`, "false"]));
  return {
    GROK_HOME: home,
    // Claude Code's, Cursor's and Codex's folders are found under HOME: there, there are none.
    HOME: home,
    GROK_AUTH_PATH: process.env.GROK_AUTH_PATH ?? join(grokHome(), "auth.json"),
    GROK_OFFICIAL_MARKETPLACE_AUTO_REGISTER: "false",
    ...Object.fromEntries(off),
  };
}

/**
 * What Grok writes in its home as it runs (Grok 1.0.92, seen live 2026-11-28): its sessions, logs, memory, the
 * docs and bundled files it unpacks, and its caches and locks. Nothing else there is writable by the turn: not its
 * config, hooks, skills, agents or plugins, AGENTS.md or a dotfile (security scan, 2026-11-28: an allowlist).
 */
export const GROK_DIRS = ["sessions", "logs", "memory-v2", "bundled", "docs", "installed-plugins"];
export const GROK_FILES = [
  ...[".config-init.lock", ".metadata_version", "agent_id", "experiments_remote.json", "managed_config.lock"],
  ...["models_cache.json", "models_cache.json.lock", "settings_cache.json", "README.md"],
  ...["worktrees.db", "worktrees.db-journal", "worktrees.db-wal", "worktrees.db-shm"],
];

/**
 * Grok for ion's own turns (Plan 22 Task 4; the user, 2026-11-28: "Start lean"), in a home made for this one turn
 * under `dir`, which must be new: none of your ~/.grok skills, plugins, servers or hooks, nor what it reads from Claude
 * Code, Cursor and Codex, and hardened like the judge's. The turn may write there only what Grok must (GROK_DIRS,
 * GROK_FILES), and the home goes after the turn (security scan, 2026-11-28: a turn could plant a skill, AGENTS.md or a
 * dotfile the next one loaded). ion's gate hook is written there.
 */
export function grokLean(
  dir: string,
  gate?: GateEnv,
): { env: Record<string, string>; paths: Partial<SandboxPaths> } {
  const home = join(dir, "home");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Throws when it's there: a home is never reused.
  mkdirSync(home, { mode: 0o700 });
  for (const d of GROK_DIRS) mkdirSync(join(home, d), { mode: 0o700 });
  const write = [...GROK_DIRS, ...GROK_FILES].map((f) => join(home, f));
  const env = grokBareEnv(dir);
  if (gate) grokGateEnv(gate, home);
  // Its home is in ion's folder, which a run's sandbox keeps from it: all of it may be read, only that written.
  return { env, paths: { read: [home], write } };
}

/** The judge's Grok home may be written (its sessions, logs, bundled files); its config there may not. */
export const grokBarePaths = (dir: string) => ({
  write: [join(dir, "home")],
  noWrite: [join(dir, "home", "config.toml")],
});
