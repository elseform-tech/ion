import {
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

/** What Grok loads from its home besides its config, which a turn may not write. */
const LOADED = ["hooks", "skills", "agents", "plugins"];

/**
 * Grok for ion's own turns (Plan 22 Task 4; the user, 2026-11-28: "Start lean"), in a home of their own under `dir`
 * (one per ion): none of your ~/.grok skills, plugins, servers or hooks, nor what it reads from Claude Code, Cursor and
 * Codex, and hardened like the judge's. That home is made anew at every start but for its sessions (security scan,
 * 2026-11-28: a turn could plant a skill, AGENTS.md or a dotfile the next one loaded), so the ion's session goes on;
 * what Grok loads from it can't be written by the turn. ion's gate hook is written there afresh.
 */
export function grokLean(
  dir: string,
  gate?: GateEnv,
): { env: Record<string, string>; paths: Partial<SandboxPaths> } {
  const home = join(dir, "home");
  // Made anew but for its sessions: nothing a turn left there (a skill, AGENTS.md, a dotfile) reaches the next.
  if (existsSync(home))
    for (const f of readdirSync(home))
      if (f !== "sessions") rmSync(join(home, f), { recursive: true, force: true });
  const env = grokBareEnv(dir);
  if (gate) grokGateEnv(gate, home);
  return { env, paths: { write: [home], noWrite: ["config.toml", ...LOADED].map((f) => join(home, f)) } };
}

/** The judge's Grok home may be written (its sessions, logs, bundled files); its config there may not. */
export const grokBarePaths = (dir: string) => ({
  write: [join(dir, "home")],
  noWrite: [join(dir, "home", "config.toml")],
});
