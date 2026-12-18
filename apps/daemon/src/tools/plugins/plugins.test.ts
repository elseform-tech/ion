import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AskFirst } from "../../api/errors.js";
import { parseSource } from "./install.js";
import { git, home, kit, part, put, repo } from "./test/repos.js";

// Plan 24 Task 1: plugins installed into ion's home from a pinned git source, split into parts (made-up local repos,
// no network, no model).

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
    // Plan 27: a subagent runs on every agent (natively, or through ion's `subagent` tool on Codex).
    expect(part(p, "agent:analyzer").runsIn).toEqual(all);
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

  // Plan 24 Review Focus 5: a hook that reads Claude's transcript gets null for it in ion, so its rule can't match;
  // its part says so, never shown as fully working.
  it("a hook needing transcript_path says it can't fully run", async () => {
    const { plugins } = home();
    const src = repo(".", (root) => {
      put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "tx" }));
      put(
        join(root, "hooks", "check.py"),
        "import json,sys\nd=json.load(sys.stdin)\nopen(d['transcript_path'])\n",
      );
      const hook = { type: "command", command: 'python3 "${CLAUDE_PLUGIN_ROOT}/hooks/check.py"' };
      put(join(root, "hooks", "hooks.json"), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [hook] }] } }));
    });
    const p = await plugins.add(src.dir);
    expect(part(p, "hook:PreToolUse")).toMatchObject({
      runsIn: "ion",
      why: "rules on the conversation: Claude Code only",
      conversation: true,
    });
    // The user, 2026-11-29: its Bash and file rules run everywhere; only rules on the conversation are Claude's.
    expect(part(p, "hook:PreToolUse").partial).toBeUndefined();
    expect(part(await plugins.add(repo().dir), "hook:PreToolUse").why).toBeUndefined();
  });

  // Plan 24 Task 7 live check, 2026-11-29: hookify's hooks read transcript_path in core/rule_engine.py, a module their
  // scripts import, not in the scripts themselves; its "A turn ends" row said nothing about it.
  it("a hook whose script imports a module that reads transcript_path says it can't fully run", async () => {
    const { plugins } = home();
    const src = repo(".", (root) => {
      put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "tx" }));
      put(join(root, "core", "__init__.py"), "");
      put(join(root, "core", "rules.py"), "def read(d):\n    return open(d.get('transcript_path'))\n");
      put(
        join(root, "hooks", "stop.py"),
        "import json,sys\nfrom core.rules import read\nread(json.load(sys.stdin))\n",
      );
      put(join(root, "hooks", "lib", "t.js"), "module.exports = (d) => d.transcript_path;\n");
      put(join(root, "hooks", "after.js"), 'const t = require("./lib/t.js");\n');
      const stop = { type: "command", command: 'python3 "${CLAUDE_PLUGIN_ROOT}/hooks/stop.py"' };
      const after = { type: "command", command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/after.js"' };
      put(
        join(root, "hooks", "hooks.json"),
        JSON.stringify({ hooks: { Stop: [{ hooks: [stop] }], PostToolUse: [{ hooks: [after] }] } }),
      );
    });
    const p = await plugins.add(src.dir);
    const why = "rules on the conversation: Claude Code only";
    expect(part(p, "hook:Stop").why).toBe(why);
    expect(part(p, "hook:PostToolUse").why).toBe(why);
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
    // The first commit's SHA, in full, without what came later. A short SHA is refused (automated scan #3: a pin
    // matched by its prefix).
    const b = home();
    await expect(b.plugins.add(src.dir, src.sha.slice(0, 8), { path: "plugins/kit" })).rejects.toThrow(/40/);
    const first = await b.plugins.add(src.dir, src.sha, { path: "plugins/kit" });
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

  it("refuses a source that isn't a git URL, or a commit that isn't a SHA, before git sees it", async () => {
    const { plugins } = home();
    await expect(plugins.add("--upload-pack=touch /tmp/x")).rejects.toThrow(/git URL/);
    await expect(plugins.add("ext::sh -c touch% /tmp/x")).rejects.toThrow(/git URL/);
    await expect(plugins.add(repo().dir, "main")).rejects.toThrow(/SHA/);
    expect(parseSource("git@github.com:o/r.git")).toEqual({
      url: "git@github.com:o/r.git",
    });
    expect(parseSource(`https://x.dev/r.git@${"0".repeat(40)}`)).toEqual({
      url: "https://x.dev/r.git",
      commit: "0".repeat(40),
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
    // Any change in the plugin's folder turns every part off (Task 1 review, Important 1).
    expect(part(p, "hook:PreToolUse")).toMatchObject({
      on: false,
      why: "the plugin's files changed since you turned it on",
    });
    put(join(dir, "kit", "source", "hooks", "pretooluse.py"), "import os\n");
    p = (await plugins.list())[0]!;
    expect(part(p, "hook:PreToolUse")).toMatchObject({
      on: false,
      why: "its files changed since you turned it on",
    });
    expect(part(p, "command:kit").why).toBe("the plugin's files changed since install");
    p = await plugins.setPart("kit", "skill:rules", true, { hash: part(p, "skill:rules").hash });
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
          // Its parts by kind, read from its folder in the repo (Task 6: Discover shows them).
          counts: { mcp: 2, skill: 1, hook: 3, command: 1, agent: 1, "output-style": 1, other: 1 },
        },
        {
          name: "far",
          source: "https://github.com/someone/far.git",
          commit: "a".repeat(40),
        },
      ],
      notes: ["out left out: its folder is outside the repo"],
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

  // Plan 24 Task 2 ruling, 2026-11-28: an ion's turn gets no plugin skills either (and so no --plugin-dir on Grok).
  it("forRun on an ion's turn has no hooks, no native parts and no skills", async () => {
    const { dir, plugins } = home();
    await plugins.add(repo().dir);
    for (const id of ["skill:rules", "hook:PreToolUse", "command:kit", "mcp:docs"])
      await plugins.setPart("kit", id, true);
    const ions = await plugins.forRun("claude-code", true);
    expect(ions.hooks).toEqual([]);
    expect(ions.native).toEqual([]);
    expect(ions.skillRoots).toEqual([]);
    // Nor plugin servers: an ion's turn has only your own (Plan 24 Task 6 builder, 2026-11-29).
    expect(ions.mcp).toEqual([]);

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
    expect(chat.skillRoots).toEqual([join(dir, "kit", "copy", "skills", "rules")]);
    expect((await plugins.forRun("codex", false)).native).toEqual([]);
  });

  // Plan 27: a subagent part on reaches every agent's run, never an ion's turn; off, nowhere.
  it("forRun gives the subagents on to every agent's chat, none to an ion's turn", async () => {
    const { dir, plugins } = home();
    await plugins.add(repo().dir);
    for (const a of ["claude-code", "codex", "grok-build", "opencode"])
      expect((await plugins.forRun(a, false)).agents).toEqual([]);
    await plugins.setPart("kit", "agent:analyzer", true);
    for (const a of ["claude-code", "codex", "grok-build", "opencode"]) {
      const run = await plugins.forRun(a, false);
      expect(run.agents).toMatchObject([
        { id: "agent:analyzer", plugin: "kit", folder: join(dir, "kit", "copy", "agents", "analyzer.md") },
      ]);
      expect(run.native.map((n) => n.id)).not.toContain("agent:analyzer");
    }
    expect((await plugins.forRun("codex", true)).agents).toEqual([]);
  });

  // Task 3 review, Minor 8: a guard hook an agent can make crash or hang (crafted input) lets the call go on; you can
  // set it to refuse instead. Off by default.
  it("a hook part can be set to refuse when it fails, off by default", async () => {
    const { plugins } = home();
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "hook:PreToolUse", true);
    expect((await plugins.forRun("codex", false)).hooks[0]?.failClosed).toBeUndefined();
    await plugins.setFailClosed("kit", "hook:PreToolUse", true);
    expect((await plugins.forRun("codex", false)).hooks[0]).toMatchObject({
      id: "hook:PreToolUse",
      failClosed: true,
    });
    // Still on: the setting isn't part of what you approved.
    expect(part((await plugins.list())[0]!, "hook:PreToolUse").on).toBe(true);
    await plugins.setFailClosed("kit", "hook:PreToolUse", false);
    expect((await plugins.forRun("codex", false)).hooks[0]?.failClosed).toBeUndefined();
    await expect(plugins.setFailClosed("kit", "skill:rules", true)).rejects.toThrow("isn't a hook");
  });

  // Plan 24 Task 5: a plugin's after-tool hook runs through each agent's own after-tool hook; an agent without one
  // shows it. And Task 4 leftover: with no sandbox here, a hook runs in the project's folder, not the chat's worktree.
  it("an agent without it lists the part as not on <agent>; with no sandbox, it says where it runs", async () => {
    const make = (root: string) => {
      put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "after" }));
      const hook = (command: string) => [{ hooks: [{ type: "command", command }] }];
      put(
        join(root, "hooks", "hooks.json"),
        JSON.stringify({ hooks: { PostToolUse: hook("echo a"), PreToolUse: hook("echo b") } }),
      );
    };
    const place = (sandbox: "seatbelt" | "none") => () => ({ sandbox, afterless: ["Fake"] });
    const { plugins } = home(undefined, undefined, undefined, place("seatbelt"));
    const p = await plugins.add(repo(".", make).dir);
    expect(part(p, "hook:PostToolUse").why).toBe("not on Fake");
    expect(part(p, "hook:PreToolUse").why).toBeUndefined();
    const bare = home(undefined, undefined, undefined, place("none")).plugins;
    const q = await bare.add(repo(".", make).dir);
    expect(part(q, "hook:PreToolUse").why).toBe("runs in the project's folder: this computer has no sandbox");
    expect(part(q, "hook:PostToolUse").why).toBe(
      "not on Fake; runs in the project's folder: this computer has no sandbox",
    );
  });

  it("remove takes the plugin out of ion's home", async () => {
    const { dir, plugins } = home();
    await plugins.add(repo().dir);
    await plugins.remove("kit");
    expect(await plugins.list()).toEqual([]);
    expect(existsSync(join(dir, "kit"))).toBe(false);
  });
});

// Dec 16: built-ins must use the same consent and integrity checks as installed packages.
it.each(["github", "playwright"])("stages %s as a disabled package", async (name) => {
  const { plugins } = home();
  const k = await plugins.add("builtin:" + name);
  expect(k.parts.map((p) => p.id)).toEqual(["mcp:" + name]);
  expect(k.parts[0]?.on).toBe(false);
  expect((await plugins.list())[0]?.hash).toEqual(k.hash);
});

// Dec 16: generated packages have no Git remote for the background updater.
it("never asks Git to fetch built-in or chat app labels", async () => {
  const { plugins } = home();
  await plugins.add("builtin:github");
  await plugins.draft({ name: "docs", category: "Other", server: { url: "https://example.invalid" } });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(await plugins.checkUpdates()).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});
