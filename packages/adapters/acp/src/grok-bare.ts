import { closeSync, constants, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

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
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFresh(
    join(home, "config.toml"),
    `[skills]\nignore = [${JSON.stringify(join(home, "bundled"))}]\n\n[subagents]\nenabled = false\n`,
  );
  const off = OTHERS.flatMap((k) => THEIRS.map((t) => [`GROK_${k}_${t}_ENABLED`, "false"]));
  return {
    GROK_HOME: home,
    // Claude Code's, Cursor's and Codex's folders are found under HOME: there, there are none.
    HOME: home,
    GROK_AUTH_PATH: process.env.GROK_AUTH_PATH ?? join(grokHome(), "auth.json"),
    GROK_SUBAGENTS: "0",
    GROK_OFFICIAL_MARKETPLACE_AUTO_REGISTER: "false",
    ...Object.fromEntries(off),
  };
}

/** The judge's Grok home may be written (its sessions, logs, bundled files); its config there may not. */
export const grokBarePaths = (dir: string) => ({
  write: [join(dir, "home")],
  noWrite: [join(dir, "home", "config.toml")],
});
