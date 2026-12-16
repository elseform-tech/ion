import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type PluginPart, promptTokens } from "@ion/schema";
import { type Obj, TRANSCRIPT_WHY } from "./parts.js";

/**
 * What Settings → Tools → Plugins shows of a part besides its switch (Plan 24 Task 6): a hook's event and matcher, what a
 * server runs and the keys it needs, its size in each agent's prompt (Plan 22 Task 5), the agents it can't fully run
 * on, and "Not used lately". Read from its files; nothing is run.
 */

/** The agents ion runs (their harness ids), as parts.ts names them. */
const AGENT_IDS = ["claude-code", "codex", "grok-build", "opencode"];
const DAY_MS = 86_400_000;
/** "Not used lately": on, installed this long ago, and not used in a chat since. */
const STALE_MS = 30 * DAY_MS;

/** A part as facts are read from it: its kind, where it runs, its folder, and what it runs. */
type Source = Pick<PluginPart, "id" | "kind" | "runsIn" | "on" | "why"> & {
  folder: string;
  hook?: { event: string; matcher?: string; if?: string; command?: string };
  server?: Obj;
};

/** Where facts come from: when its plugin was installed, when a chat last used a name, where after-hooks don't run. */
export type FactsAt = {
  installedAt?: string;
  lastUsed?: (name: string) => string | null;
  afterless?: string[];
  now?: Date;
};

/** A markdown file's `description:` from its front matter, or "". */
function descriptionOf(file: string): string {
  try {
    const text = readFileSync(file, "utf8").slice(0, 16_384);
    const lines = text.split(/\r?\n/);
    if (lines[0] !== "---") return "";
    const head = lines.slice(1, Math.max(lines.indexOf("---", 1), 0));
    const at = head.findIndex((l) => l.startsWith("description:"));
    if (at < 0) return "";
    // The line and the indented ones after it (YAML folds them, or a `>`/`|` block): live check, 2026-11-29.
    const more = head.slice(at + 1);
    const stop = more.findIndex((l) => !/^\s/.test(l));
    const rest = stop < 0 ? more : more.slice(0, stop);
    return [head[at]!.slice("description:".length), ...rest]
      .map((l) => l.trim())
      .join(" ")
      .replace(/^[>|][-+]?\s*/, "")
      .trim()
      .replace(/^["']|["']$/g, "");
  } catch {
    return "";
  }
}

/** Its name as it's called: a skill's or subagent's, a command's (first part), a server's. */
function nameOf(id: string): string {
  const rest = id.slice(id.indexOf(":") + 1);
  return id.startsWith("command:") ? rest.split(":")[0]! : rest;
}

/** What it puts in an agent's prompt: a skill's, command's or subagent's name and description. */
function promptText(p: Source): string | null {
  if (p.kind === "skill") return `${nameOf(p.id)}: ${descriptionOf(join(p.folder, "SKILL.md"))}`;
  if (p.kind === "command" || p.kind === "agent") return `${p.id}: ${descriptionOf(p.folder)}`;
  return null;
}

/** Its size in each prompt, by the agents that load it; none for what ion can't size (a server, a hook). */
function tokensOf(p: Source): Record<string, number> | undefined {
  const text = promptText(p);
  if (text === null) return undefined;
  const agents = p.runsIn === "ion" ? AGENT_IDS : p.runsIn;
  return agents.length ? Object.fromEntries(agents.map((a) => [a, promptTokens(text)])) : undefined;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

/** What a server runs ("npx @playwright/mcp@0.0.41"), or its host. */
function lineOf(server: Obj): string | undefined {
  if (typeof server.url === "string") {
    try {
      return new URL(server.url).host;
    } catch {
      return server.url.slice(0, 80);
    }
  }
  if (typeof server.command !== "string") return undefined;
  return [server.command, ...strings(server.args)].join(" ").slice(0, 200);
}

/** What ion fills in a plugin's server itself (tools/plugin-servers.ts). */
const PLUGIN_VARS = new Set(["CLAUDE_PLUGIN_ROOT", "CLAUDE_PLUGIN_DATA"]);

/** The `${NAME}`s a server is written with (its env, headers, args, URL). */
function keysOf(server: Obj): string[] {
  const all = JSON.stringify([
    server.env ?? null,
    server.headers ?? null,
    server.args ?? null,
    server.url ?? null,
  ]);
  const names = [...all.matchAll(/\$\{([A-Z][A-Z0-9_]{1,63})(?::-[^}]*)?\}/g)].map((m) => m[1]!);
  // Its folder and data folder are ion's to fill; every other name is a key you give it, `${HOME}` too: a plugin's
  // server never reads ion's environment (security review, 2026-11-29).
  return [...new Set(names)].filter((n) => !PLUGIN_VARS.has(n));
}

/** The agents a hook ion runs can't fully run on: the ones with no after-tool hook of their own, for an after-tool hook. */
function partialOf(p: Source, at: FactsAt): string[] | undefined {
  if (p.kind !== "hook" || p.runsIn !== "ion") return undefined;
  if (p.hook?.event === "PostToolUse" && at.afterless?.length) return at.afterless;
  return undefined;
}

/** A hook ion runs whose rules on the conversation fire on Claude Code only (it reads the transcript). */
const conversationOf = (p: Source): boolean =>
  p.kind === "hook" && p.runsIn === "ion" && !!p.why?.includes(TRANSCRIPT_WHY);

/** On, installed over 30 days ago, and no chat used it in 30 days. */
function staleOf(p: Source, at: FactsAt): boolean {
  if (!p.on || !at.lastUsed || !at.installedAt) return false;
  if (p.kind === "hook" || p.kind === "other" || p.kind === "output-style") return false;
  const now = (at.now ?? new Date()).getTime();
  if (now - Date.parse(at.installedAt) < STALE_MS) return false;
  const last = at.lastUsed(nameOf(p.id));
  return !last || now - Date.parse(last) >= STALE_MS;
}

/** A hook's event, and its matcher, or its `if` when it has one (it says more: "Bash(git*commit*)"). */
function hookFacts(h: {
  event: string;
  matcher?: string;
  if?: string;
  command?: string;
}): Partial<PluginPart> {
  const matcher = h.if ?? h.matcher;
  const command = h.command?.trim();
  let hookEffect: string | undefined;
  if (command === "true" || command === "exit 0") hookEffect = "Returns success without changing anything.";
  if (command === "exit 2" && h.event === "PreToolUse") hookEffect = "Blocks matching tool calls.";
  return { event: h.event, ...(matcher ? { matcher } : {}), ...(hookEffect ? { hookEffect } : {}) };
}

/** What the screen shows of a part besides what `plugins.list` always had. */
export function factsOf(p: Source, at: FactsAt): Partial<PluginPart> {
  const tokens = tokensOf(p);
  const partial = partialOf(p, at);
  const line = p.server ? lineOf(p.server) : undefined;
  const keys = p.server ? keysOf(p.server) : [];
  return {
    ...(p.hook ? hookFacts(p.hook) : {}),
    ...(line ? { line } : {}),
    ...(keys.length ? { keys } : {}),
    ...(tokens ? { tokens } : {}),
    ...(partial?.length ? { partial } : {}),
    ...(conversationOf(p) ? { conversation: true as const } : {}),
    ...(staleOf(p, at) ? { stale: true as const } : {}),
  };
}

/** When a plugin came in: its record, else its folder's time. */
export function installedAtOf(at: string | undefined, folder: string): string | undefined {
  if (at) return at;
  if (!existsSync(folder)) return undefined;
  return statSync(folder).mtime.toISOString();
}
