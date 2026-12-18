import { mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFile, reservedServer, type SandboxPaths } from "@ion/adapter-kit";
import { parse, stringify } from "smol-toml";
import { type GateEnv, grokGateEnv } from "./gate.js";
import { GROK_DIRS, GROK_FILES, grokHome, writeFresh } from "./grok-bare.js";

/**
 * A Grok chat's own home (the user, 2026-11-29: a worker chat gets exactly what ion's Plugins page has on, nothing
 * more). Grok loads the plugins you installed for it, the plugins you installed for Claude Code (their hooks started
 * `claude` on every Grok tool call, spending your Claude quota), ~/.grok/hooks and the skills in ~/.claude/skills, and
 * has no switch for any of it but its config.toml (Grok 1.0.92: `GROK_CONFIG` can't set `[plugins]`, and no variable
 * turns Claude Code's plugins off). So a chat runs in a home ion makes for each run, in ion's data folder: everything
 * of ~/.grok linked in (your sessions, so a chat continues; its caches, logs and bundled skills) except your config,
 * hooks, skills, plugins, installed plugins, catalogs, folder trust and sign-in; a config.toml of ion's, your own less
 * its plugins, catalogs and hooks (and less its servers and skills with "Use its own tools" off), with every Claude Code
 * plugin turned off by name and other agents' skill folders ignored; and ion's gate hook. ion's own plugins come with
 * `--plugin-dir`. Your files are only read, never written.
 */

/** What of ~/.grok a chat's home leaves out: what loads plugins, hooks and skills, your folder trust, your sign-in. */
const LEFT_OUT = new Set([
  "hooks",
  "skills",
  "plugins",
  "installed-plugins",
  "marketplace-cache",
  "trusted_folders.toml",
  "trusted_folders.toml.lock",
  "managed_config.toml",
]);
const leftOut = (name: string, own: boolean) =>
  (LEFT_OUT.has(name) && !(own && name === "skills")) ||
  name.startsWith("config.toml") ||
  name.startsWith("auth");

/**
 * What a run may write in its home (commit security review, 2026-11-29: an allowlist, never "all but"): what Grok writes
 * as it runs (Grok 1.0.92, seen live; the same list as ion's own turns'), less `installed-plugins`, of which only its
 * lock. Its atomic saves' temp files in the top folder (`.<pid>.<n>.tmp`, `settings_cache.json.tmp.*`) are refused:
 * live, the chat runs on without them (only those caches go unsaved).
 */
const WRITES = [
  ...GROK_DIRS.filter((d) => d !== "installed-plugins"),
  ...GROK_FILES,
  "installed-plugins/registry.lock",
];

/** The sections of your config.toml a chat never gets: they load plugins, catalogs of them, and hooks. */
const NEVER = ["plugins", "marketplace", "hooks"];
/** And without your own tools: your servers and skill folders. */
const OWN = ["mcp_servers", "skills"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Your Grok config.toml as an object; missing, too big or unreadable is nothing. */
function yourConfig(file: string): Obj {
  const text = readSmallFile(file, 1024 * 1024);
  if (text === null) return {};
  try {
    return parse(text) as Obj;
  } catch {
    return {};
  }
}

/** The plugins Claude Code has (installed, or named in its settings): Grok turns on the ones its settings turn on. */
function claudePluginNames(home: string): string[] {
  const read = (f: string): Obj => {
    try {
      const v = JSON.parse(readSmallFile(join(home, ".claude", ...f.split("/")), 4 * 1024 * 1024) ?? "{}");
      return isObj(v) ? v : {};
    } catch {
      return {};
    }
  };
  const keys = (v: unknown) => (isObj(v) ? Object.keys(v) : []);
  const ids = [
    ...keys(read("settings.json").enabledPlugins),
    ...keys(read("plugins/installed_plugins.json").plugins),
  ];
  // ion's own run plugin is "ion-skills": never turned off.
  return [...new Set(ids.map((id) => id.split("@")[0]!).filter((n) => n && n !== "ion-skills"))].sort();
}

/** The skill folders of other agents Grok reads by itself (Claude Code's, Cursor's, Codex's), and the shared one. */
const otherSkills = (home: string, own: boolean) => [
  ...[".claude", ".cursor", ".codex"].map((d) => join(home, d, "skills")),
  ...(own ? [] : [join(home, ".agents", "skills")]),
];

/**
 * ion's config.toml for a chat's Grok: yours less what loads plugins and hooks; Claude Code's plugins off by name; your
 * servers named like one of ion's left out (the user, 2026-11-29: ion's wins).
 */
function chatConfig(o: { grok: string; home: string; own: boolean; servers: string[] }): string {
  const c = yourConfig(join(o.grok, "config.toml"));
  for (const k of [...NEVER, ...(o.own ? [] : OWN)]) delete c[k];
  if (isObj(c.mcp_servers)) {
    for (const [name, spec] of Object.entries(c.mcp_servers)) {
      if (reservedServer(o.servers, name, spec)) delete c.mcp_servers[name];
    }
  }
  const skills = isObj(c.skills) ? c.skills : {};
  const ignore = Array.isArray(skills.ignore) ? skills.ignore.filter((x) => typeof x === "string") : [];
  c.skills = { ...skills, ignore: [...new Set([...ignore, ...otherSkills(o.home, o.own)])] };
  c.plugins = { disabled: claudePluginNames(o.home) };
  return stringify(c);
}

/**
 * `servers`: the names of the servers ion gives the run (its own Grok servers by those names are left out);
 * `leaveOut`: its own skill folders named like a skill of ion's that's on (the user, 2026-11-29: ion's wins).
 */
type ChatHomeOpts = {
  own: boolean;
  gate?: GateEnv;
  grok?: string;
  home?: string;
  servers?: string[];
  leaveOut?: string[];
};

/** Your ~/.grok/skills as a folder of ion's: each skill linked in, less the ones left out. */
function linkSkills(from: string, to: string, skipped: Set<string>): void {
  mkdirSync(to, { mode: 0o700 });
  let names: string[] = [];
  try {
    names = readdirSync(from);
  } catch {
    // not a folder: no skills of its own
  }
  for (const n of names.filter((x) => !skipped.has(join(from, x)))) symlinkSync(join(from, n), join(to, n));
}

/**
 * Makes a chat run's Grok home in `dir` (ion's folder for this run; made fresh at each start, a retry's too) and says
 * its environment and what of it the run's sandbox may read and write.
 */
export function grokChatHome(
  dir: string,
  o: ChatHomeOpts,
): { env: Record<string, string>; paths: Partial<SandboxPaths> } {
  const grok = o.grok ?? grokHome();
  const user = o.home ?? homedir();
  const home = join(dir, "home");
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true, mode: 0o700 });
  let names: string[] = [];
  try {
    names = readdirSync(grok);
  } catch {
    // no Grok folder yet: Grok makes what it needs in this one
  }
  const skipped = new Set(o.leaveOut ?? []);
  for (const name of names.filter((n) => !leftOut(n, o.own))) {
    if (name === "skills" && skipped.size) linkSkills(join(grok, name), join(home, name), skipped);
    else symlinkSync(join(grok, name), join(home, name));
  }
  writeFresh(
    join(home, "config.toml"),
    chatConfig({ grok, home: user, own: o.own, servers: o.servers ?? [] }),
  );
  // Grok locks its plugin list at every start: the folder is there, so only the lock is written.
  mkdirSync(join(home, "installed-plugins"), { mode: 0o700 });
  if (o.gate) grokGateEnv(o.gate, home);
  return {
    env: {
      GROK_HOME: home,
      GROK_AUTH_PATH: process.env.GROK_AUTH_PATH ?? join(grok, "auth.json"),
      // Its official catalog isn't added, nor its plugins installed, in a home of ion's.
      GROK_OFFICIAL_MARKETPLACE_AUTO_REGISTER: "false",
    },
    // In ion's folder, which a run's sandbox keeps from it: all of it may be read; only what Grok must write, written
    // (nothing that loads code or says what loads: its config, ion's hook, skills, plugins, agents, commands, rules,
    // AGENTS.md, servers' files, trust). The home is made fresh at each start.
    paths: { read: [home], write: WRITES.map((f) => join(home, f)) },
  };
}
