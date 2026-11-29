import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createPlugins, type Latest, type Place, type Plugins, type SandboxFor } from "../index.js";
import type { Fetch } from "../install.js";

/** For tests: plugins made up in local git repos (no network, no model). */

const sign = async (t: string) => createHash("sha256").update(`test-key:${t}`).digest("hex").slice(0, 32);
export const put = (p: string, t: string) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, t);
};
export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

/** A plugin in the shape of the research's: a skill, a command, a subagent, hooks, servers, a style, an LSP key. */
export function kit(root: string): void {
  put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "kit", lspServers: {} }));
  put(
    join(root, "skills", "rules", "SKILL.md"),
    "---\nname: rules\nallowed-tools: [Bash]\n---\nWrite rules.",
  );
  put(join(root, "commands", "kit.md"), "---\nallowed-tools: [Read]\n---\nDo it.");
  put(join(root, "agents", "analyzer.md"), "---\nname: analyzer\nmodel: inherit\n---\nLook.");
  put(join(root, "output-styles", "plain.md"), "Plain words.");
  put(join(root, "hooks", "pretooluse.py"), "import sys\nprint('{}')\n");
  put(
    join(root, "hooks", "hooks.json"),
    JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            hooks: [
              {
                type: "command",
                command: 'python3 "${CLAUDE_PLUGIN_ROOT}/hooks/pretooluse.py"',
                timeout: 10,
              },
            ],
          },
        ],
        Stop: [
          {
            hooks: [{ type: "command", command: "echo done", asyncRewake: true }],
          },
        ],
        Notification: [{ hooks: [{ type: "command", command: "echo hi" }] }],
      },
    }),
  );
  put(
    join(root, ".mcp.json"),
    JSON.stringify({
      docs: { type: "http", url: "https://mcp.example.com/mcp" },
      browser: { command: "npx", args: ["@playwright/mcp@latest"] },
    }),
  );
}

/** A git repo holding the plugin (at `sub`), committed: its folder and commit. */
export function repo(sub = ".", make: (root: string) => void = kit): { dir: string; sha: string } {
  const dir = mkdtempSync(join(tmpdir(), "ion-plugin-src-"));
  git(dir, "init", "-q");
  make(join(dir, sub));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "one");
  return { dir, sha: git(dir, "rev-parse", "HEAD") };
}

export function home(latest?: Latest, fetch?: Fetch, sandboxFor?: SandboxFor, place?: Place) {
  const dir = join(mkdtempSync(join(tmpdir(), "ion-plugins-")), "plugins");
  const bare = createPlugins({
    ...{ dir, sign, ...(latest ? { latest } : {}), ...(fetch ? { fetch } : {}) },
    ...(sandboxFor ? { sandboxFor } : {}),
    // Where hooks run, fixed for tests (the machine's own sandbox and agents otherwise).
    place: place ?? (() => ({ sandbox: "seatbelt", afterless: [] })),
  });
  // The tests' repos are local folders: `plugins` adds and reads them as --local does; `bare` as given.
  const plugins: Plugins = {
    ...bare,
    add: (source, commit, o = {}) => bare.add(source, commit, { local: true, ...o }),
    catalog: (source, commit, o = {}) => bare.catalog(source, commit, { local: true, ...o }),
  };
  return { dir, plugins, bare };
}

export const part = <T extends { id: string }>(p: { parts: T[] }, id: string): T =>
  p.parts.find((x) => x.id === id)!;
