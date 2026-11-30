import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { PluginPart } from "@ion/schema";
import { filesUnder, hashBytes, hashFiles, hashTree } from "./tree.js";
import { readsTranscript, usesOfCommand, usesOfFiles, usesOfServer } from "./uses.js";
import { movingOf, type Moving } from "./moving.js";

/**
 * A Claude-format plugin read into parts (research, 2026-11-28, "An ion plugin"): skills, commands and subagents from
 * ion's copy (what agents get, without `hooks/`); hooks, MCP servers, output styles and anything else from the plugin
 * as fetched. Each part has one place it runs, what it uses, and a hash of the files it's made of.
 */

/** The agents ion runs (their harness ids). */
const AGENT_IDS = ["claude-code", "codex", "grok-build", "opencode"];
/** Commands: Claude Code natively, and Grok, which reads a plugin's (research, live). */
const CLAUDE_GROK = ["claude-code", "grok-build"];
/** The hook events ion runs for every agent (research: Recommendation). */
const ION_EVENTS = new Set(["PreToolUse", "PostToolUse", "UserPromptSubmit", "SessionStart", "Stop"]);
/** Hook fields only Claude Code knows (security-guidance's). */
const CLAUDE_FIELDS = ["if", "asyncRewake", "rewakeMessage"];
/**
 * A hook ion runs that reads Claude's transcript (Review Focus 5): its rules on the conversation fire on Claude Code
 * only (ion gives the others `transcript_path` as null); its other rules everywhere (the user, 2026-11-29).
 */
export const TRANSCRIPT_WHY = "rules on the conversation: Claude Code only";
/** Manifest keys ion reads, or that are only about the plugin. */
const KNOWN = new Set(
  [
    "$schema",
    "name",
    "version",
    "description",
    "author",
    "homepage",
    "repository",
    "license",
    "keywords",
    "category",
    "tags",
    "commands",
    "agents",
    "skills",
    "hooks",
    "mcpServers",
    "outputStyles",
  ].map((k) => k.toLowerCase()),
);

export type Obj = Record<string, unknown>;
export type HookSpec = {
  event: string;
  matcher?: string;
  /** Claude's `if` (a Claude Code only field): shown in place of the matcher, which it narrows. */
  if?: string;
  command: string;
  timeout?: number;
};

/** A part as read from disk: `folder` is its place in ion's home; `hash` covers the files it's made of. */
export type ReadPart = Omit<PluginPart, "on" | "changed"> & {
  hash: string;
  folder: string;
  hook?: HookSpec;
  server?: Obj;
  moving?: Moving;
};

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string");

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch {
    return undefined;
  }
}

/** A path the plugin names, only when it stays inside the plugin. */
function within(root: string, rel: string): string | null {
  const p = resolve(root, rel);
  return p === resolve(root) || p.startsWith(`${resolve(root)}${sep}`) ? p : null;
}

export function manifestOf(root: string): Obj {
  const m = readJson(join(root, ".claude-plugin", "plugin.json"));
  return isObj(m) ? m : {};
}

/** Files under `dir` (inside `root`), relative to `root`. */
const filesIn = (root: string, dir: string): string[] =>
  existsSync(dir) ? filesUnder(dir).map((f) => relative(root, join(dir, f)).split(sep).join("/")) : [];

/**
 * A hash of a part's files in both folders: ion's copy (what agents read) and the plugin as fetched (Task 1 review:
 * an edit to source/skills went unseen). `rel` is the same path in each.
 */
const bothHash = (source: string, copy: string, rels: { copy: string[]; source: string[] }) =>
  hashFiles(source, rels.source, hashFiles(copy, rels.copy));

/**
 * A skill part's hash (skill folder `d`): its files in ion's copy, or `copied`, the bytes read from there for a run
 * (Task 2 review, Minor 3: what a run gets is checked against what you turned on), and in the plugin as fetched.
 */
export function skillHashOf(
  at: { source: string; copy: string },
  d: string,
  copied?: { rel: string; bytes: Buffer }[],
): string {
  const source = filesIn(at.source, join(at.source, "skills", d));
  const inner = copied ? hashBytes(copied) : hashBytes(runFiles(at.copy, d));
  return hashFiles(at.source, source, inner);
}

/**
 * A subagent part's hash from the bytes read for a run (`rel`: its file in ion's copy, `agents/<name>.md`) and its file
 * in the plugin as fetched: what a run gets is checked against what you turned on, as a skill's is.
 */
export const agentHashOf = (at: { source: string; copy: string }, rel: string, bytes: Buffer): string =>
  hashFiles(at.source, [rel], hashBytes([{ rel, bytes }]));

const SKILL_MD = /^skill\.md$/i;

/**
 * The files of skill `d` in ion's copy that a run gets, as ion's skill reader takes them (skills/find.ts): SKILL.md,
 * then the rest but dotfiles, dot folders and deeper SKILL.mds (coordinator, 2026-11-28: a .gitkeep counted in the
 * hash but never reached the run, so an untouched skill was refused). A dotfile still counts in the plugin's tree hash.
 */
function runFiles(copy: string, d: string): { rel: string; bytes: Buffer }[] {
  const base = `skills/${d}/`;
  return filesIn(copy, join(copy, "skills", d)).flatMap((rel) => {
    const segs = rel.slice(base.length).split("/");
    if (segs.some((x) => x.startsWith("."))) return [];
    if (segs.length === 1 && SKILL_MD.test(segs[0]!))
      return [{ rel: `${base}SKILL.md`, bytes: readFileSync(join(copy, rel)) }];
    if (segs.some((x) => SKILL_MD.test(x))) return [];
    return [{ rel, bytes: readFileSync(join(copy, rel)) }];
  });
}

/** Skills in ion's copy: each folder with a SKILL.md, for every agent natively. */
function skillParts(source: string, copy: string): ReadPart[] {
  const dir = join(copy, "skills");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .filter((d) => existsSync(join(dir, d, "SKILL.md")))
    .map((d) => {
      const files = filesIn(copy, join(dir, d));
      return {
        ...{
          id: `skill:${d}`,
          kind: "skill" as const,
          runsIn: AGENT_IDS,
          uses: usesOfFiles(files),
        },
        ...{
          hash: skillHashOf({ source, copy }, d),
          folder: join(dir, d),
        },
      };
    });
}

/**
 * Commands or subagents in ion's copy: each markdown file. Commands are native to Claude Code and Grok; a subagent runs
 * on every agent (Plan 27): natively on Claude Code, Grok and opencode, through ion's `subagent` tool on Codex.
 */
function markdownParts(source: string, copy: string, kind: "command" | "agent"): ReadPart[] {
  const dir = join(copy, `${kind}s`);
  return filesIn(copy, dir)
    .filter((f) => /\.md$/i.test(f))
    .map((f) => ({
      id: `${kind}:${f
        .slice(kind.length + 2)
        .replace(/\.md$/i, "")
        .replaceAll("/", ":")}`,
      ...{ kind, runsIn: kind === "agent" ? AGENT_IDS : CLAUDE_GROK, uses: [] },
      ...{ hash: bothHash(source, copy, { copy: [f], source: [f] }), folder: join(copy, f) },
    }));
}

/** Where a hook can run: ion for the events it hosts; Claude Code alone for other events or Claude-only fields. */
function hookPlace(event: string, item: Obj): Pick<ReadPart, "runsIn" | "why"> {
  if (!ION_EVENTS.has(event))
    return {
      runsIn: ["claude-code"],
      why: `Claude Code only: ion doesn't run ${event}`,
    };
  const fields = CLAUDE_FIELDS.filter((k) => k in item);
  if ((item.type ?? "command") !== "command") fields.push(`a ${String(item.type)} hook`);
  if (typeof item.shell === "string" && item.shell !== "bash") fields.push(`shell ${item.shell}`);
  return fields.length
    ? {
        runsIn: ["claude-code"],
        why: `Claude Code only: uses ${fields.join(", ")}`,
      }
    : { runsIn: "ion" };
}

/** The plugin's hook settings: hooks/hooks.json and any the manifest names (a file or written in), as event maps. */
function hookMaps(source: string, manifest: Obj): Obj[] {
  const named = Array.isArray(manifest.hooks) ? manifest.hooks : [manifest.hooks];
  const files = [...new Set(["hooks/hooks.json", ...strings(named)].map((f) => within(source, f)))];
  const read = [...files.map((f) => (f ? readJson(f) : undefined)), ...named.filter(isObj)];
  return read.filter(isObj).map((h) => (isObj(h.hooks) ? h.hooks : h));
}

/** Each hook command in the settings, with its event and its group's matcher. */
function hookItems(maps: Obj[]): { event: string; group: Obj; item: Obj }[] {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isObj) : []);
  const groups = maps.flatMap((map) =>
    Object.entries(map).flatMap(([event, gs]) => list(gs).map((group) => ({ event, group }))),
  );
  return groups.flatMap(({ event, group }) => list(group.hooks).map((item) => ({ event, group, item })));
}

/** What a hook runs, as ion's runner will need it. */
function specOf(event: string, group: Obj, item: Obj): HookSpec {
  const command = typeof item.command === "string" ? item.command : "";
  const matcher = typeof group.matcher === "string" ? group.matcher : undefined;
  const timeout = typeof item.timeout === "number" ? item.timeout : undefined;
  return {
    event,
    command,
    ...(matcher ? { matcher } : {}),
    ...(typeof item.if === "string" && item.if ? { if: item.if } : {}),
    ...(timeout ? { timeout } : {}),
  };
}

/** Each command a hook runs, one part each: `hook:<event>`, then `hook:<event>-2`… */
function hookParts(source: string, manifest: Obj, whole: string): ReadPart[] {
  const count = new Map<string, number>();
  return hookItems(hookMaps(source, manifest)).map(({ event, group, item }) => {
    const n = (count.get(event) ?? 0) + 1;
    count.set(event, n);
    const hook = specOf(event, group, item);
    const place = hookPlace(event, item);
    const partial = place.runsIn === "ion" && readsTranscript(hook.command, source);
    return {
      ...{
        id: n === 1 ? `hook:${event}` : `hook:${event}-${n}`,
        kind: "hook" as const,
        ...place,
        ...(partial ? { why: TRANSCRIPT_WHY } : {}),
      },
      ...{ uses: usesOfCommand(hook.command, source), hook, folder: source },
      hash: hashFiles(source, [], JSON.stringify([whole, event, group.matcher ?? null, item])),
    };
  });
}

/** The plugin's MCP servers (the manifest's, else `.mcp.json`), each run in ion's gateway for every agent. */
function mcpParts(source: string, manifest: Obj, whole: string): ReadPart[] {
  const named = strings(manifest.mcpServers);
  const paths = named.length ? named : [".mcp.json"];
  // Written in the manifest, else every file it names (Task 1 review, Minor 7: only the first was read), else .mcp.json.
  const files = isObj(manifest.mcpServers)
    ? [manifest.mcpServers]
    : paths.map((f) => readJson(within(source, f) ?? ""));
  const servers = Object.assign(
    {},
    ...files.map((f) => (isObj(f) && isObj(f.mcpServers) ? f.mcpServers : f)).filter(isObj),
  ) as Obj;
  return Object.entries(servers)
    .filter((e): e is [string, Obj] => isObj(e[1]))
    .map(([name, server]) => {
      const moving = movingOf(server, source);
      return {
        ...{
          id: `mcp:${name}`,
          kind: "mcp" as const,
          runsIn: "ion" as const,
          uses: usesOfServer(server, source),
        },
        ...{
          server,
          folder: source,
          hash: hashFiles(source, [], JSON.stringify([whole, name, server])),
        },
        ...(moving ? { moving } : {}),
      };
    });
}

/** Output styles: Claude Code's own (the manifest's folders or files, else `output-styles/`). */
function outputStyleParts(source: string, manifest: Obj): ReadPart[] {
  const named = strings(manifest.outputStyles);
  const places = (named.length ? named : ["output-styles"]).map((p) => within(source, p));
  const files = places.flatMap((p) => {
    if (!p || !existsSync(p)) return [];
    return /\.md$/i.test(p) ? [relative(source, p).split(sep).join("/")] : filesIn(source, p);
  });
  return [...new Set(files)]
    .filter((f) => /\.md$/i.test(f))
    .map((f) => ({
      id: `output-style:${f.replace(/^.*\//, "").replace(/\.md$/i, "")}`,
      ...{ kind: "output-style" as const, runsIn: ["claude-code"], uses: [] },
      ...{
        why: "Claude Code only",
        hash: hashFiles(source, [f]),
        folder: join(source, f),
      },
    }));
}

/** What ion doesn't read (an LSP server, a key it doesn't know): listed with the reason, never dropped. */
function otherParts(source: string, manifest: Obj): ReadPart[] {
  const keys = Object.keys(manifest).filter((k) => !KNOWN.has(k.toLowerCase()));
  const lsp = existsSync(join(source, ".lsp.json")) ? [".lsp.json"] : [];
  return [...keys, ...lsp].map((k) => ({
    ...{ id: `other:${k}`, kind: "other" as const, runsIn: [], uses: [] },
    ...{
      why: `ion doesn't read ${k}`,
      folder: source,
      hash: hashFiles(source, [], JSON.stringify(manifest[k] ?? k)),
    },
  }));
}

/** The manifest's component keys that name paths. */
const PATH_KEYS = ["commands", "agents", "skills", "hooks", "mcpServers", "outputStyles"];

/** Each path the manifest names that ion doesn't take: outside the plugin, or not there (Task 1 review, Minor 7). */
export function manifestNotes(source: string): string[] {
  const manifest = manifestOf(source);
  return PATH_KEYS.flatMap((key) =>
    strings(Array.isArray(manifest[key]) ? manifest[key] : [manifest[key]]).flatMap((p) => {
      const at = within(source, p);
      if (!at) return [`${key} ${p} left out (outside the plugin)`];
      return existsSync(at) ? [] : [`${key} ${p} left out (not there)`];
    }),
  );
}

/** Every part of the plugin fetched to `source`, whose copy for agents is `copy`. */
export function readParts(source: string, copy: string): ReadPart[] {
  const manifest = manifestOf(source);
  // A hook or a server can run or read any file of the plugin: its hash covers all of them.
  const whole = hashTree(source);
  return [
    ...mcpParts(source, manifest, whole),
    ...skillParts(source, copy),
    ...hookParts(source, manifest, whole),
    ...markdownParts(source, copy, "command"),
    ...markdownParts(source, copy, "agent"),
    ...outputStyleParts(source, manifest),
    ...otherParts(source, manifest),
  ];
}
