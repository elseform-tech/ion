import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { AskFirst } from "../../api/errors.js";
import { createPlugins, type Latest } from "./index.js";
import { parseSource } from "./install.js";

// Plan 24 Task 1: plugins installed into ion's home from a pinned git source, split into parts (made-up local repos,
// no network, no model).

const sign = async (t: string) => createHash("sha256").update(`test-key:${t}`).digest("hex").slice(0, 32);
const put = (p: string, t: string) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, t);
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

/** A plugin in the shape of the research's: a skill, a command, a subagent, hooks, servers, a style, an LSP key. */
function kit(root: string): void {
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
function repo(sub = ".", make: (root: string) => void = kit): { dir: string; sha: string } {
  const dir = mkdtempSync(join(tmpdir(), "ion-plugin-src-"));
  git(dir, "init", "-q");
  make(join(dir, sub));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "one");
  return { dir, sha: git(dir, "rev-parse", "HEAD") };
}

function home(latest?: Latest) {
  const dir = join(mkdtempSync(join(tmpdir(), "ion-plugins-")), "plugins");
  return {
    dir,
    plugins: createPlugins({ dir, sign, ...(latest ? { latest } : {}) }),
  };
}

const part = (p: { parts: { id: string }[] }, id: string) => p.parts.find((x) => x.id === id)!;

describe("plugins in ion's home", () => {
  it("a Claude-format plugin is split into its parts, each off", async () => {
    const src = repo();
    const { plugins } = home();
    const p = await plugins.add(src.dir);
    expect(p.parts.map((x) => x.id)).toEqual([
      "mcp:docs",
      "mcp:browser",
      "skill:rules",
      "hook:PreToolUse",
      "hook:Stop",
      "hook:Notification",
      "command:kit",
      "agent:analyzer",
      "output-style:plain",
      "other:lspServers",
    ]);
    expect(p.parts.every((x) => !x.on)).toBe(true);
    expect((await plugins.list()).map((x) => x.name)).toEqual(["kit"]);
  });

  it("a part's runsIn follows the research table", async () => {
    const { plugins } = home();
    const p = await plugins.add(repo().dir);
    const all = ["claude-code", "codex", "grok-build", "opencode"];
    expect(part(p, "skill:rules").runsIn).toEqual(all);
    expect(part(p, "command:kit").runsIn).toEqual(["claude-code", "grok-build"]);
    expect(part(p, "agent:analyzer").runsIn).toEqual(["claude-code", "grok-build"]);
    expect(part(p, "mcp:docs")).toMatchObject({
      runsIn: "ion",
      uses: ["network"],
    });
    expect(part(p, "hook:PreToolUse")).toMatchObject({
      runsIn: "ion",
      uses: ["python"],
    });
    expect(part(p, "hook:Stop")).toMatchObject({
      runsIn: ["claude-code"],
      why: "Claude Code only: uses asyncRewake",
    });
    expect(part(p, "hook:Notification").runsIn).toEqual(["claude-code"]);
    expect(part(p, "output-style:plain").runsIn).toEqual(["claude-code"]);
    expect(part(p, "other:lspServers")).toMatchObject({
      runsIn: [],
      why: "ion doesn't read lspServers",
    });
  });

  it("install pins the commit and hashes the folder", async () => {
    const src = repo("plugins/kit");
    put(join(src.dir, "plugins", "kit", "skills", "later", "SKILL.md"), "Later.");
    git(src.dir, "add", "-A");
    git(src.dir, "commit", "-qm", "two");
    const head = git(src.dir, "rev-parse", "HEAD");
    const a = home();
    const tip = await a.plugins.add(src.dir, undefined, {
      path: "plugins/kit",
    });
    expect(tip.commit).toBe(head);
    expect(tip.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(tip.parts.some((x) => x.id === "skill:later")).toBe(true);
    // A short SHA: the first commit, pinned in full, without what came later.
    const b = home();
    const first = await b.plugins.add(src.dir, src.sha.slice(0, 8), {
      path: "plugins/kit",
    });
    expect(first.commit).toBe(src.sha);
    expect(first.parts.some((x) => x.id === "skill:later")).toBe(false);
    // ion runs hooks from the plugin as fetched; agents get the copy without hooks/.
    expect(existsSync(join(b.dir, "kit", "source", "hooks", "hooks.json"))).toBe(true);
    expect(readdirSync(join(b.dir, "kit", "copy")).sort()).toEqual([
      ".claude-plugin",
      "agents",
      "commands",
      "skills",
    ]);
    await expect(b.plugins.add(src.dir, src.sha, { path: "plugins/kit" })).rejects.toThrow(/installed/);
  });

  it("refuses a source git could run, or a commit that isn't a SHA", async () => {
    const { plugins } = home();
    await expect(plugins.add("--upload-pack=touch /tmp/x")).rejects.toThrow(/git URL/);
    await expect(plugins.add("ext::sh -c touch% /tmp/x")).rejects.toThrow(/git URL/);
    await expect(plugins.add(repo().dir, "main")).rejects.toThrow(/SHA/);
    expect(parseSource("git@github.com:o/r.git")).toEqual({
      url: "git@github.com:o/r.git",
    });
    expect(parseSource("https://x.dev/r.git@0fbfda5")).toEqual({
      url: "https://x.dev/r.git",
      commit: "0fbfda5",
    });
  });

  // Review Focus 1: an update, an edit or tampering after install turns the changed part off, with why, until it's
  // turned on again.
  it("a changed file turns its part off with a reason", async () => {
    const { dir, plugins } = home();
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "skill:rules", true);
    await plugins.setPart("kit", "hook:PreToolUse", true);
    put(join(dir, "kit", "copy", "skills", "rules", "SKILL.md"), "---\nname: rules\n---\nSomething else.");
    let p = (await plugins.list())[0]!;
    expect(part(p, "skill:rules")).toMatchObject({
      on: false,
      why: "its files changed since you turned it on",
    });
    expect(part(p, "hook:PreToolUse").on).toBe(true);
    put(join(dir, "kit", "source", "hooks", "pretooluse.py"), "import os\n");
    p = (await plugins.list())[0]!;
    expect(part(p, "hook:PreToolUse")).toMatchObject({
      on: false,
      why: "its files changed since you turned it on",
    });
    expect(part(p, "command:kit").why).toBeUndefined();
    p = await plugins.setPart("kit", "skill:rules", true);
    expect(part(p, "skill:rules")).toMatchObject({ on: true });
    expect(part(p, "skill:rules").why).toBeUndefined();
  });

  it("a marketplace is listed, nothing installed", async () => {
    const src = repo(".", (root) => {
      kit(join(root, "plugins", "kit"));
      put(
        join(root, ".claude-plugin", "marketplace.json"),
        JSON.stringify({
          name: "shop",
          plugins: [
            { name: "kit", description: "A kit", source: "./plugins/kit" },
            {
              name: "far",
              source: {
                source: "github",
                repo: "someone/far",
                sha: "a".repeat(40),
              },
            },
            { name: "out", source: "../outside" },
          ],
        }),
      );
    });
    const { dir, plugins } = home();
    const c = await plugins.catalog(src.dir);
    expect(c).toEqual({
      name: "shop",
      commit: src.sha,
      plugins: [
        {
          name: "kit",
          description: "A kit",
          source: src.dir,
          commit: src.sha,
          path: "plugins/kit",
        },
        {
          name: "far",
          source: "https://github.com/someone/far.git",
          commit: "a".repeat(40),
        },
      ],
    });
    expect(await plugins.list()).toEqual([]);
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  });

  it("an @latest server is pinned or asks", async () => {
    const pinnedHome = home(async (kind, name) =>
      kind === "npm" && name === "@playwright/mcp" ? "1.2.3" : null,
    );
    const p = await pinnedHome.plugins.add(repo().dir);
    expect(part(p, "mcp:browser").why).toBeUndefined();
    await pinnedHome.plugins.setPart("kit", "mcp:browser", true);
    const run = await pinnedHome.plugins.forRun("codex", false);
    expect(run.mcp[0]?.server).toEqual({
      command: "npx",
      args: ["@playwright/mcp@1.2.3"],
    });

    const asks = home(async () => null);
    const q = await asks.plugins.add(repo().dir);
    expect(part(q, "mcp:browser").why).toMatch(/newest version/);
    await expect(asks.plugins.setPart("kit", "mcp:browser", true)).rejects.toBeInstanceOf(AskFirst);
    const r = await asks.plugins.setPart("kit", "mcp:browser", true, {
      confirm: true,
    });
    expect(part(r, "mcp:browser").on).toBe(true);
  });

  it("forRun on an ion's turn has no hooks and no native parts", async () => {
    const { dir, plugins } = home();
    await plugins.add(repo().dir);
    for (const id of ["skill:rules", "hook:PreToolUse", "command:kit", "mcp:docs"])
      await plugins.setPart("kit", id, true);
    const ions = await plugins.forRun("claude-code", true);
    expect(ions.hooks).toEqual([]);
    expect(ions.native).toEqual([]);
    expect(ions.skillRoots).toEqual([join(dir, "kit", "copy", "skills", "rules")]);
    expect(ions.mcp.map((m) => m.id)).toEqual(["mcp:docs"]);

    const chat = await plugins.forRun("claude-code", false);
    expect(chat.hooks).toMatchObject([
      {
        id: "hook:PreToolUse",
        event: "PreToolUse",
        timeout: 10,
        folder: join(dir, "kit", "source"),
      },
    ]);
    expect(chat.native.map((n) => n.id)).toEqual(["command:kit"]);
    expect((await plugins.forRun("codex", false)).native).toEqual([]);
  });

  it("remove takes the plugin out of ion's home", async () => {
    const { dir, plugins } = home();
    await plugins.add(repo().dir);
    await plugins.remove("kit");
    expect(await plugins.list()).toEqual([]);
    expect(existsSync(join(dir, "kit"))).toBe(false);
  });
});
