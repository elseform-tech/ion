import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize, resolve, sep } from "node:path";
import type { PluginUse } from "@ion/schema";

/**
 * What a part's code uses, read from its command and the scripts it names (research, 2026-11-28: consent must say
 * "runs Python, uses the network, uses your Claude account"). A best reading of the text, shown before it's turned on.
 */

const PYTHON = /(^|[\s/"'])(python3?|uv|uvx)(\s|$|")|\.py\b/;
const NODE = /(^|[\s/"'])(node|npx|bunx?|deno|pnpm|npm)(\s|$|")|\.[cm]?js\b|\.ts\b/;
const NETWORK_CMD = /(^|[\s/"'])(npx|uvx|bunx|curl|wget|docker)(\s|$|")|pip3? install|https?:\/\//;
const SHELL = /\.(sh|bash|cmd)\b|(^|[\s/"'])(ba)?sh(\s|$|")|&&|\|\||[;|`]|\$\(/;
const CLAUDE =
  /ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|claude_agent_sdk|claude-agent-sdk|@anthropic-ai\/|import anthropic|from anthropic|\bclaude\s+(-p|--print)\b/;
const NETWORK_TEXT =
  /pip3? install|urllib\.request|\brequests\.(get|post)|https?:\/\/[\w.-]+\/|\bfetch\(|\bcurl\b|\bwget\b/;
/** Scripts a command names inside the plugin (`${CLAUDE_PLUGIN_ROOT}/hooks/x.py`). */
const SCRIPT = /\$\{?CLAUDE_PLUGIN_ROOT\}?\/([\w./-]+)/g;
const MAX_READ = 1024 * 1024;

/** The text of a script inside the plugin, or "" (outside it, missing, too big). */
function scriptText(root: string, rel: string): string {
  const p = resolve(root, rel);
  if (!p.startsWith(`${resolve(root)}${sep}`)) return "";
  try {
    const t = readFileSync(p);
    return t.length > MAX_READ ? "" : t.toString("utf8");
  } catch {
    return "";
  }
}

/** The uses, in a fixed order. */
const ordered = (s: Set<PluginUse>): PluginUse[] =>
  (["python", "node", "shell", "network", "claude-account"] as const).filter((u) => s.has(u));

/** What a script inside the plugin uses, by its name, its first line and its text. */
function usesOfScript(root: string, rel: string, s: Set<PluginUse>): void {
  const text = scriptText(root, rel);
  if (/\.py$/.test(rel) || /^#!.*python/.test(text)) s.add("python");
  if (/\.[cm]?js$/.test(rel) || /^#!.*node/.test(text)) s.add("node");
  if (/\.(sh|bash|cmd)$/.test(rel) || /^#!.*\b(ba|z)?sh\b/.test(text)) s.add("shell");
  if (NETWORK_TEXT.test(text)) s.add("network");
  if (CLAUDE.test(text)) s.add("claude-account");
}

/** A hook's or a server's command line, and the scripts it names inside the plugin. */
export function usesOfCommand(line: string, root: string): PluginUse[] {
  const s = new Set<PluginUse>();
  const found: [RegExp, PluginUse][] = [
    [PYTHON, "python"],
    [NODE, "node"],
    [SHELL, "shell"],
    [NETWORK_CMD, "network"],
    [CLAUDE, "claude-account"],
  ];
  for (const [re, use] of found) if (re.test(line)) s.add(use);
  for (const m of line.matchAll(SCRIPT)) usesOfScript(root, m[1] ?? "", s);
  return ordered(s);
}

/** A skill's own scripts, by their kind (ion turns off a skill's `!` lines on Claude; its scripts can still be run). */
export function usesOfFiles(rels: string[]): PluginUse[] {
  const s = new Set<PluginUse>();
  for (const r of rels) {
    if (/\.py$/.test(r)) s.add("python");
    if (/\.([cm]?js|ts)$/.test(r)) s.add("node");
    if (/\.(sh|bash)$/.test(r)) s.add("shell");
  }
  return ordered(s);
}

/** An MCP server as written: a remote one uses the network; a local one, what its command runs. */
export function usesOfServer(server: Record<string, unknown>, root: string): PluginUse[] {
  if (typeof server.url === "string") return ["network"];
  const args = Array.isArray(server.args) ? server.args.filter((a) => typeof a === "string") : [];
  return usesOfCommand([String(server.command ?? ""), ...args].join(" "), root);
}

/**
 * Whether a hook reads Claude's transcript (`transcript_path`), in its command or the scripts it names inside the
 * plugin: ion gives it null (plugins research, "Hard cases"), so a rule that needs it never matches.
 */
export function readsTranscript(line: string, root: string): boolean {
  if (line.includes("transcript_path")) return true;
  const seen = new Set<string>();
  const todo = [...line.matchAll(SCRIPT)].map((m) => m[1] ?? "");
  // The scripts it names and the plugin's own modules they import (hookify reads it in core/rule_engine.py: live
  // check, 2026-11-29), a few levels and files deep.
  while (todo.length && seen.size < MAX_FILES) {
    const rel = normalize(todo.shift()!);
    if (seen.has(rel)) continue;
    seen.add(rel);
    const text = scriptText(root, rel);
    if (text.includes("transcript_path")) return true;
    todo.push(...importsOf(rel, text, root));
  }
  return false;
}

const MAX_FILES = 24;
/** A script's relative imports in JavaScript: `require("./x")`, `import("./x")`, `from "./x"`. */
const JS_IMPORTS = [
  /require\(["'](\.\.?\/[^"']+)["']\)/g,
  /import\(["'](\.\.?\/[^"']+)["']\)/g,
  /from ["'](\.\.?\/[^"']+)["']/g,
];
const exists = (root: string, rel: string) => scriptText(root, rel) !== "" || existsSync(resolve(root, rel));

/** Where a Python module may be, from a script in `dir`: `.a.b` beside it (each dot a folder up), `a.b` from the root or beside it. */
function pyPaths(dir: string, dots: string, mod: string): string[] {
  const path = mod.split(".").join("/");
  const bases = dots ? [join(dir, "../".repeat(dots.length - 1))] : [".", dir];
  return bases.flatMap((b) => [join(b, `${path}.py`), join(b, path, "__init__.py")]);
}

/** `from .a.b import x` and `import a.b`, read word by word. */
function pyImports(dir: string, text: string): string[] {
  return text.split("\n").flatMap((line) => {
    const [first, mod = "", then] = line.trim().split(/\s+/);
    if (first === "from" && then === "import")
      return pyPaths(dir, /^\.*/.exec(mod)![0], mod.replace(/^\.+/, ""));
    return first === "import" ? pyPaths(dir, "", mod.replace(/,$/, "")) : [];
  });
}

/** A JavaScript file's relative imports, with the endings Node would try. */
const jsImports = (dir: string, text: string): string[] =>
  JS_IMPORTS.flatMap((re) =>
    [...text.matchAll(re)].flatMap((m) => {
      const to = join(dir, m[1] ?? "");
      return [to, `${to}.js`, `${to}.mjs`, `${to}.cjs`, `${to}.ts`];
    }),
  );

/** The plugin's own files a script imports, as paths inside the plugin (others, and packages, are left out). */
function importsOf(rel: string, text: string, root: string): string[] {
  const found = /\.py$/.test(rel) ? pyImports(dirname(rel), text) : jsImports(dirname(rel), text);
  return found.filter((f) => !f.startsWith("..") && exists(root, f));
}
