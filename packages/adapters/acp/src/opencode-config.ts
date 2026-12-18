import { createHash, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { parseJsonc, readSmallFile, reservedServer } from "@ion/adapter-kit";

/**
 * opencode's own config, carried into a file of ion's. With "Use its own tools" on (the user, 2026-11-21: agents bring
 * their own), your servers (`mcp`), skill folders, agents, commands and instructions come along; never your plugins
 * (the `plugin` list, your config folder's plugin files: hook code; the user, 2026-11-29, a worker chat gets what
 * ion's Plugins page has on, nothing more), only ion's gate plugin. Off: only ion's tools (the user, 2026-11-21: "Only
 * ion's, plus Import"). opencode loads servers and plugins from its own config folder (`$XDG_CONFIG_HOME/opencode`:
 * opencode.json(c), config.json, plugin/), from `~/.opencode`, and from OPENCODE_CONFIG / OPENCODE_CONFIG_DIR. Its
 * `--pure` drops every plugin, ion's gate too, and an inline config can't take servers or plugins away (it merges;
 * plugins add up), checked on opencode 1.18.8. So ion points XDG_CONFIG_HOME at a folder of its own, and opencode's own
 * home (OPENCODE_TEST_HOME, where it finds `~/.opencode`) at the same folder, which has no `.opencode` (the user,
 * 2026-11-29: ~/.opencode/plugin loaded in every chat), and carries what both your configs say besides servers and
 * plugins in ion's file. Your own files are only read, never changed.
 */

const MAX = 1024 * 1024;
const FILES = ["config.json", "opencode.json", "opencode.jsonc"];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One config file as an object: missing, too big or unreadable is nothing. */
function readConfig(path: string): Record<string, unknown> {
  const text = readSmallFile(path, MAX);
  if (text === null) return {};
  try {
    const v = parseJsonc(text);
    return isObject(v) ? v : {};
  } catch {
    return {};
  }
}

/** Your config folder for opencode, as opencode finds it. */
export const userConfigHome = (): string => process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
/** Your config folders for opencode, in the order opencode lets them win: its config folder, then `~/.opencode`. */
const userConfigDirs = (): string[] => [join(userConfigHome(), "opencode"), join(homedir(), ".opencode")];

/** Without its plugins (hook code; the user, 2026-11-29: never carried into ion's chats). */
function withoutPlugins(c: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...c };
  delete rest.plugin;
  return rest;
}

/** Without its servers, plugins and skill folders. */
function withoutTools(c: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...c };
  delete rest.mcp;
  delete rest.plugin;
  delete rest.skills;
  return rest;
}

/**
 * The skill folders opencode reads with your own tools (task review, 2026-11-21): its own (your config folder's, which
 * moving XDG_CONFIG_HOME would drop) and the home ones it reads from Claude Code and the shared folder, then any your
 * config names; external skills are off (OPENCODE_DISABLE_EXTERNAL_SKILLS), so a project's never come by themselves.
 */
export function ownSkillPaths(base: Record<string, unknown>): string[] {
  const yours = isObject(base.skills) && Array.isArray(base.skills.paths) ? base.skills.paths : [];
  // Never Claude Code's (~/.claude/skills): another agent's skills come only as ion turns them on (the user, 2026-11-29).
  const home = [join(userConfigHome(), "opencode", "skills"), join(homedir(), ".agents", "skills")];
  return [...new Set([...home, ...yours.filter((p): p is string => typeof p === "string")])];
}

/** A skills folder as opencode reads it (`~/…` from your home, else as written). */
const expanded = (p: string) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

/**
 * Its own skill folders less the skills left out (the user, 2026-11-29: ion's wins on a shared name): a folder holding
 * one becomes each of its other skills' folders (opencode reads a folder's skills wherever SKILL.md is, so a skill's
 * own folder is a path too).
 */
function ownSkillPathsLess(paths: string[], leaveOut: string[]): string[] {
  if (!leaveOut.length) return paths;
  const out = new Set(leaveOut.map((p) => resolve(p)));
  return paths.flatMap((p) => {
    const dir = resolve(expanded(p));
    if (![...out].some((l) => dirname(l) === dir)) return [p];
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return [];
    }
    return names.map((n) => join(dir, n)).filter((x) => !out.has(x) && !n0(x));
  });
}

/** A dotfile: opencode doesn't read a skill there. */
const n0 = (p: string) => p.slice(p.lastIndexOf("/") + 1).startsWith(".");

/** A subagent file of ion's run plugin (`agents/<name>.md`, written by ion): its name, description and text. */
function subagentOf(md: string): { name: string; description: string; prompt: string } | null {
  const m = /^---\nname: ([a-z0-9-]+)\ndescription: (".*")\n(?:[a-z]+: .*\n)*---\n([\s\S]*)$/.exec(md);
  if (!m) return null;
  try {
    return { name: m[1]!, description: String(JSON.parse(m[2]!)), prompt: m[3]! };
  } catch {
    return null;
  }
}

/**
 * The run plugin's subagents as opencode agents (Plan 27): each a `subagent` its `task` tool calls, that only reads
 * (no edits, no web, no shell, no subagent of its own: Review Focus 1 and 2), on the chat's model.
 */
function opencodeAgents(dir: string | undefined): Record<string, unknown> {
  const folder = dir ? join(dir, "agents") : null;
  if (!folder || !existsSync(folder)) return {};
  const agents = readdirSync(folder)
    .filter((f) => f.endsWith(".md"))
    .map((f) => subagentOf(readFileSync(join(folder, f), "utf8")))
    .filter((a): a is NonNullable<typeof a> => a !== null);
  if (!agents.length) return {};
  // No shell at all (commit security review, 2026-11-30): opencode's own globs match the whole command line, so
  // `git diff; rm -rf x` passed `git diff*`. A subagent reads with read, grep, glob and list; the worker names the files.
  const permission = { edit: "deny", webfetch: "deny", bash: "deny" };
  const tools = {
    write: false,
    edit: false,
    patch: false,
    bash: false,
    task: false,
    todowrite: false,
    webfetch: false,
  };
  return {
    agent: Object.fromEntries(
      agents.map((a) => [
        a.name,
        { mode: "subagent", description: a.description, prompt: a.prompt, permission, tools },
      ]),
    ),
  };
}

/**
 * What a chat's opencode is told inline for ion's wins (the user, 2026-11-29): its own servers named like one ion
 * gives over ACP turned off (opencode merges by name), and its own skill folders less the skills left out, after the
 * run's plugin folder (`dir`). Nothing when there's nothing to say.
 */
export function precedenceInline(
  dir: string | undefined,
  own: boolean,
  o: { servers: string[]; leaveOut: string[] },
): Record<string, unknown> {
  const base = own ? carriedConfig(true) : {};
  const mine = own ? ownSkillPaths(base) : [];
  const kept = ownSkillPathsLess(mine, o.leaveOut);
  const ion = dir ? [join(dir, "skills")] : [];
  const changed = kept.length !== mine.length || kept.some((p, i) => p !== mine[i]);
  const skills = dir || changed ? { skills: { paths: [...ion, ...kept] } } : {};
  // Every server opencode loads of its own: the config ion builds from your config folder's and ~/.opencode's
  // (commit security review, 2026-11-29; #74 carries both into ion's file).
  const theirs = isObject(base.mcp) ? base.mcp : {};
  const off = Object.keys(theirs).filter((n) => reservedServer(o.servers, n, theirs[n]));
  const mcp = off.length ? { mcp: Object.fromEntries(off.map((n) => [n, { enabled: false }])) } : {};
  return { ...skills, ...mcp, ...opencodeAgents(dir) };
}

/** Shallow merge, one level into objects (what opencode merges deeply, enough for its top-level sections). */
function merge(a: Record<string, unknown>, b: Record<string, unknown>, depth = 1): Record<string, unknown> {
  const overrides = Object.entries(b).map(([key, value]) => {
    const previous = Object.hasOwn(a, key) ? a[key] : undefined;
    const next =
      depth > 0 && isObject(previous) && isObject(value) ? merge(previous, value, depth - 1) : value;
    return [key, next];
  });
  return Object.fromEntries([...Object.entries(a), ...overrides]);
}

/** A path in your config that's relative (not absolute, not `~/…`, not a link): made whole against your folder. */
const relative = (p: string) => !isAbsolute(p) && !p.startsWith("~") && !/^[a-z]+:\/\//i.test(p);

/** `{file:./x}` anywhere in a value, made whole against `dir` (opencode reads it relative to the config file). */
function wholeFiles(v: unknown, dir: string): unknown {
  if (typeof v === "string")
    return v.replace(/\{file:([^}]+)\}/g, (m, f: string) => (relative(f) ? `{file:${join(dir, f)}}` : m));
  if (Array.isArray(v)) return v.map((x) => wholeFiles(x, dir));
  if (!isObject(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, wholeFiles(x, dir)]));
}

/**
 * Your config file as ion carries it (servers and skill folders only with your own tools; never your plugins: the
 * user, 2026-11-29, a worker chat gets what ion's Plugins page has on, nothing more), paths made whole.
 */
function carried(c: Record<string, unknown>, dir: string, own: boolean): Record<string, unknown> {
  const out = wholeFiles(own ? withoutPlugins(c) : withoutTools(c), dir) as Record<string, unknown>;
  if (Array.isArray(out.instructions))
    out.instructions = out.instructions.map((x) => (typeof x === "string" && relative(x) ? join(dir, x) : x));
  return out;
}

/**
 * The base of the config ion writes for opencode: what your opencode config says (your config folder's files, then
 * `~/.opencode`'s, then an inline config in ion's environment). Without your own tools, servers and skill folders are
 * left out; plugins always are.
 */
export function carriedConfig(own = false): Record<string, unknown> {
  let base: Record<string, unknown> = {};
  for (const dir of userConfigDirs())
    for (const f of FILES) base = merge(base, carried(readConfig(join(dir, f)), dir, own));
  let inline: unknown = null;
  try {
    inline = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? "{}");
  } catch {
    // ignore an unreadable inline config; ion's permissions still apply
  }
  if (isObject(inline)) {
    base = merge(base, own ? withoutPlugins(inline) : withoutTools(inline));
  }
  return base;
}

/** ion's own folder in your cache folder (`$XDG_CACHE_HOME/ion`, else `~/.cache/ion`). */
const ionCache = (): string => join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "ion");

/**
 * ion's config folder for opencode: one per ion home (`<cache>/ion/opencode/<short hash of ION_HOME>`, `default`
 * without one), so what opencode installs there for its plugin package, once, is kept. Live, 2026-11-21: a fresh
 * folder made a chat's start wait on that install and time out; one per ion data folder made every test's daemon
 * install it again. Final review, 2026-11-21: one per computer let the tour, a dev daemon and the app rewrite it
 * under each other. It's inside one of ion's own folders: no run can write there.
 */
type ConfigVariant = "bare" | "noweb" | "lean" | "ion";

export const ionConfigHome = (own = false, variant?: ConfigVariant): string => {
  const home = process.env.ION_HOME;
  const key = home ? createHash("sha256").update(resolve(home)).digest("hex").slice(0, 12) : "default";
  // With your own tools, a folder of its own: chats and ion's judge (ion's tools only) start opencode at the same
  // time, and one file for both would be rewritten under the other's start.
  const profile = own ? `${key}-own` : key;
  return join(ionCache(), "opencode", variant ? `${profile}-${variant}` : profile);
};

/** Deny native edits, and shell execution for an Ion turn, after any wildcard. */
export function readOnlyConfig(config: Record<string, unknown>, noShell: boolean): Record<string, unknown> {
  const { mode, ...base } = config;
  const agents = isObject(base.agent) ? base.agent : {};
  const legacy = Object.entries(isObject(mode) ? mode : {}).flatMap(([name, value]) => {
    if (!isObject(value)) return [];
    const current = agents[name];
    return [[name, { ...merge(isObject(current) ? current : {}, value, Infinity), mode: "primary" }]];
  });
  const permissions = (value: unknown) => {
    const rules = isObject(value) ? { ...value } : {};
    if (typeof value === "string") rules["*"] = value;
    delete rules.edit;
    if (noShell) delete rules.bash;
    return { ...rules, edit: "deny", ...(noShell ? { bash: "deny" } : {}) };
  };
  return {
    ...base,
    permission: permissions(base.permission),
    agent: Object.fromEntries(
      Object.entries({ ...agents, ...Object.fromEntries(legacy) }).map(([name, value]) => [
        name,
        isObject(value) ? { ...value, permission: permissions(value.permission) } : value,
      ]),
    ),
  };
}

const UNSAFE = "ion's folder for opencode isn't safe";
/** What opencode itself keeps in its config folder for ion's plugin; everything else is removed at each start. */
const KEEP = new Set([
  "opencode.json",
  "package.json",
  "package-lock.json",
  "bun.lock",
  "node_modules",
  ".gitignore",
]);
const PLUGIN_PACKAGE = "@opencode-ai/plugin";
/**
 * What opencode writes as its config folder's .gitignore when it's missing (opencode 1.18.8, byte for byte): written
 * by ion, so opencode needn't write there in a run's sandbox (live, 2026-11-21: it stopped at its start).
 */
const GITIGNORE = "node_modules\npackage.json\npackage-lock.json\nbun.lock\n.gitignore";

/** A folder of ion's: made (only you), else checked: yours, only you, not a link. */
function ownFolder(p: string): void {
  if (!existsSync(p)) mkdirSync(p, { mode: 0o700 });
  const st = lstatSync(p);
  const mine = process.getuid ? st.uid === process.getuid() : true;
  if (st.isSymbolicLink() || !st.isDirectory() || !mine || (st.mode & 0o077) !== 0)
    throw new Error(`${UNSAFE}: ${p}`);
}

/** Writes a file whole, only you can read it, swapped in at once; nothing when it already says this. */
function writeWhole(path: string, text: string): void {
  try {
    if (readFileSync(path, "utf8") === text && (lstatSync(path).mode & 0o077) === 0) return;
  } catch {
    // not there yet
  }
  const tmp = join(dirname(path), `.ion.${process.pid}.${randomUUID()}.tmp`);
  writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
  renameSync(tmp, path);
}

/** package.json with only opencode's own plugin package (what it installs there itself). */
function onlyPluginPackage(path: string): void {
  if (!existsSync(path)) return;
  let deps: unknown;
  try {
    deps = (JSON.parse(readFileSync(path, "utf8")) as { dependencies?: unknown }).dependencies;
  } catch {
    rmSync(path, { force: true });
    return;
  }
  const version = isObject(deps) ? deps[PLUGIN_PACKAGE] : undefined;
  const kept = typeof version === "string" ? { [PLUGIN_PACKAGE]: version } : {};
  writeWhole(path, `${JSON.stringify({ dependencies: kept }, null, 2)}\n`);
}

/**
 * Puts ion's folder for opencode back to exactly what ion wants (task review, 2026-11-21: a plugin, tool, config file
 * or dependency left there would load in every later chat): its config, and only what opencode keeps for its plugin
 * package. A folder that isn't ion's own is refused plainly. Returns the folder (opencode's XDG_CONFIG_HOME).
 */
export function writeIonConfig(
  config: Record<string, unknown>,
  own = false,
  variant?: ConfigVariant,
): string {
  // An ion or a judge starts with its own tools and permissions, even when a worker starts at the same time.
  const home = ionConfigHome(own, variant);
  const cache = ionCache();
  mkdirSync(dirname(cache), { recursive: true, mode: 0o700 });
  for (const p of [cache, dirname(home), home, join(home, "opencode")]) ownFolder(p);
  const dir = join(home, "opencode");
  for (const name of readdirSync(dir))
    if (!KEEP.has(name)) rmSync(join(dir, name), { recursive: true, force: true });
  // The folder is opencode's home too (OPENCODE_TEST_HOME): a .opencode in it would load like ~/.opencode.
  rmSync(join(home, ".opencode"), { recursive: true, force: true });
  onlyPluginPackage(join(dir, "package.json"));
  if (own || variant) takePluginPackage(dir, join(ionConfigHome(false), "opencode"));
  writeWhole(join(dir, ".gitignore"), GITIGNORE);
  writeWhole(join(dir, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`);
  if (installed(dir)) prepared.add(home);
  return home;
}

/** ion's folders for opencode found ready by this daemon (its own state, never a file a run could write). */
const prepared = new Set<string>();

const versionIn = (file: string, read: (j: Record<string, unknown>) => unknown): unknown => {
  try {
    return read(JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>);
  } catch {
    return undefined;
  }
};

/**
 * opencode's plugin package is installed as opencode asked for it: the folder's package.json names a version, and
 * node_modules holds that package at that version (task review, 2026-11-21: an empty folder counted).
 */
function installed(dir: string): boolean {
  const want = versionIn(join(dir, "package.json"), (j) =>
    isObject(j.dependencies) ? j.dependencies[PLUGIN_PACKAGE] : undefined,
  );
  const pkg = join(dir, "node_modules", PLUGIN_PACKAGE, "package.json");
  const got = versionIn(pkg, (j) => (j.name === PLUGIN_PACKAGE ? j.version : undefined));
  return typeof want === "string" && want === got;
}

/**
 * opencode's plugin package, copied from ion's other folder when it's installed there and not here yet, so the first
 * chat with your own tools doesn't wait on the install (live, 2026-11-21: that wait timed a first chat out).
 */
function takePluginPackage(dir: string, from: string): void {
  if (installed(dir) || !installed(from) || lstatSync(from).isSymbolicLink()) return;
  try {
    cpSync(join(from, "node_modules"), join(dir, "node_modules"), { recursive: true });
    for (const f of ["package.json", "package-lock.json", "bun.lock"])
      if (existsSync(join(from, f)) && !existsSync(join(dir, f))) cpSync(join(from, f), join(dir, f));
  } catch {
    // opencode installs it itself
  }
}

/** Until opencode has installed its plugin package in ion's folder, a start can take long: said plainly. */
export const settingUp = (own = false): boolean => !prepared.has(ionConfigHome(own));
