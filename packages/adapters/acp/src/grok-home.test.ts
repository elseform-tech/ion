import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";
import { sandboxed, sandboxKind, withPaths } from "@ion/adapter-kit";
import { describe, expect, it } from "vitest";
import { grokChatHome } from "./grok-home.js";

type Conf = Record<string, Record<string, unknown> | undefined>;

/** What Grok 1.0.92 loads from its home (code, or what says what loads): never writable by a chat's run. */
const LOADERS = [
  ...[
    "config.toml",
    "hooks",
    "skills",
    "plugins",
    "installed-plugins",
    "agents",
    "subagents",
    "commands",
    "rules",
  ],
  ...[
    "workflows",
    "AGENTS.md",
    "mcp.json",
    "mcp_servers.json",
    "trusted_folders.toml",
    "managed_config.toml",
  ],
  ...["requirements.toml", "marketplace-cache", ".config", ".env"],
];

/** A made-up ~/.grok and home: Grok's own config, plugins, hooks and sessions; Claude Code's plugins and skills. */
function homes() {
  const root = mkdtempSync(join(tmpdir(), "ion-grokhome-"));
  const home = join(root, "me");
  const grok = join(home, ".grok");
  const put = (p: string, t: string) => {
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, t);
  };
  put(
    join(grok, "config.toml"),
    [
      "[ui]",
      'permission_mode = "always-approve"',
      "[[marketplace.sources]]",
      'name = "plugins"',
      'git = "https://example.com/plugins.git"',
      "[plugins]",
      'enabled = ["browser-use"]',
      "[mcp_servers.docs]",
      'url = "https://docs.example.com/mcp"',
      "[skills]",
      'paths = ["~/my-skills"]',
      "",
    ].join("\n"),
  );
  put(join(grok, "auth.json"), "{}");
  put(join(grok, "hooks", "cmux.json"), "{}");
  put(join(grok, "installed-plugins", "registry.json"), "{}");
  put(join(grok, "skills", "mine", "SKILL.md"), "---\nname: mine\n---\n");
  put(join(grok, "sessions", "s.json"), "{}");
  put(join(grok, "trusted_folders.toml"), "");
  put(
    join(home, ".claude", "settings.json"),
    JSON.stringify({
      enabledPlugins: { "security-guidance@claude-plugins-official": true, "ion-skills@x": true },
    }),
  );
  put(
    join(home, ".claude", "plugins", "installed_plugins.json"),
    JSON.stringify({ version: 2, plugins: { "hookify@claude-plugins-official": [] } }),
  );
  return { grok, home, dir: join(root, "data", "agent-homes", "r1") };
}

// The user, 2026-11-29: a worker chat gets exactly what ion's Plugins page has on, on every agent, nothing more. Grok
// loaded the plugins you installed for Claude Code (security-guidance's hook started `claude` on every Grok tool call,
// ~130 times in a day's evals) and its own installed plugins and hooks, and has no switch for them but its config.toml.
describe("a Grok chat's home of ion's making", () => {
  it("links your sessions and caches, never your config, hooks, skills, plugins, trust or sign-in", () => {
    const h = homes();
    const { env, paths } = grokChatHome(h.dir, { own: false, grok: h.grok, home: h.home });
    const home = join(h.dir, "home");
    expect(env.GROK_HOME).toBe(home);
    expect(env.GROK_AUTH_PATH).toBe(join(h.grok, "auth.json"));
    expect(env.GROK_OFFICIAL_MARKETPLACE_AUTO_REGISTER).toBe("false");
    expect(readlinkSync(join(home, "sessions"))).toBe(join(h.grok, "sessions"));
    for (const f of ["hooks", "skills", "trusted_folders.toml", "auth.json"])
      expect(existsSync(join(home, f))).toBe(false);
    // Its plugin list's folder is ion's and empty: only its lock is written there.
    expect(readdirSync(join(home, "installed-plugins"))).toEqual([]);
    expect(lstatSync(join(home, "config.toml")).isSymbolicLink()).toBe(false);
    // Commit security review, 2026-11-29: an allowlist of what Grok writes as it runs, never its home's top folder nor
    // anything that loads code or says what loads.
    expect(paths.read).toEqual([home]);
    expect(paths.write).toContain(join(home, "sessions"));
    expect(paths.write).toContain(join(home, "installed-plugins", "registry.lock"));
    expect(paths.write).not.toContain(home);
    const reaches = (f: string) =>
      paths.write?.some((w) => w === join(home, f) || join(home, f).startsWith(`${w}/`));
    for (const f of LOADERS) expect(reaches(f), f).toBe(false);
  });

  it("turns every Claude Code plugin off by name and ignores other agents' skills; your plugins and catalogs never come", () => {
    const h = homes();
    grokChatHome(h.dir, { own: true, grok: h.grok, home: h.home });
    const c = parse(readFileSync(join(h.dir, "home", "config.toml"), "utf8")) as Conf;
    expect(c.plugins).toEqual({ disabled: ["hookify", "security-guidance"] });
    expect(c.marketplace).toBeUndefined();
    expect(c.ui).toEqual({ permission_mode: "always-approve" });
    // With your own tools: your servers and skill folders, and your ~/.grok skills, linked.
    expect(c.mcp_servers).toEqual({ docs: { url: "https://docs.example.com/mcp" } });
    expect(c.skills?.paths).toEqual(["~/my-skills"]);
    expect(c.skills?.ignore).toEqual([".claude", ".cursor", ".codex"].map((d) => join(h.home, d, "skills")));
    expect(readlinkSync(join(h.dir, "home", "skills"))).toBe(join(h.grok, "skills"));
  });

  // Dec 18, account isolation: a differently named GitHub endpoint must stay out.
  it("removes GitHub aliases from the Grok home", () => {
    const h = homes();
    writeFileSync(
      join(h.grok, "config.toml"),
      '[mcp_servers.work]\nurl = "https://api.githubcopilot.com/mcp/"',
    );
    grokChatHome(h.dir, { own: true, grok: h.grok, home: h.home, servers: ["github"] });
    expect(parse(readFileSync(join(h.dir, "home", "config.toml"), "utf8")).mcp_servers).toEqual({});
  });

  // The user, 2026-11-29: one rule on every agent, ion's wins. A server of ion's and one of Grok's own with the same
  // name: ion's (given over ACP) is used and Grok's own is left out of the chat; so is a skill of Grok's own named
  // like one of ion's that's on.
  it("leaves out its own server and skill named like ion's; the rest of its own still come", () => {
    const h = homes();
    mkdirSync(join(h.grok, "skills", "probe"), { recursive: true });
    writeFileSync(join(h.grok, "skills", "probe", "SKILL.md"), "---\nname: probe\n---\n");
    grokChatHome(h.dir, {
      own: true,
      grok: h.grok,
      home: h.home,
      servers: ["ion", "docs"],
      leaveOut: [join(h.grok, "skills", "probe")],
    });
    const home = join(h.dir, "home");
    const c = parse(readFileSync(join(home, "config.toml"), "utf8")) as Conf;
    expect(c.mcp_servers).toEqual({});
    expect(readdirSync(join(home, "skills")).sort()).toEqual(["mine"]);
    expect(readlinkSync(join(home, "skills", "mine"))).toBe(join(h.grok, "skills", "mine"));
  });

  it("without your own tools, leaves out your servers and skills too, ~/.agents' as well", () => {
    const h = homes();
    grokChatHome(h.dir, { own: false, grok: h.grok, home: h.home });
    const c = parse(readFileSync(join(h.dir, "home", "config.toml"), "utf8")) as Conf;
    expect(c.mcp_servers).toBeUndefined();
    expect(c.skills).toEqual({
      ignore: [".claude", ".cursor", ".codex", ".agents"].map((d) => join(h.home, d, "skills")),
    });
  });

  it("writes ion's gate hook there, and starts fresh at each start (a retry's too)", () => {
    const h = homes();
    const gate = { url: "http://127.0.0.1:1/gate/k", cwd: "/w" };
    grokChatHome(h.dir, { own: false, gate, grok: h.grok, home: h.home });
    writeFileSync(join(h.dir, "home", "planted.txt"), "x");
    grokChatHome(h.dir, { own: false, gate, grok: h.grok, home: h.home });
    expect(existsSync(join(h.dir, "home", "planted.txt"))).toBe(false);
    expect(readFileSync(join(h.dir, "home", "hooks", "ion-gate.json"), "utf8")).toContain("PreToolUse");
    expect(existsSync(join(h.grok, "hooks", "ion-gate.json"))).toBe(false);
  });
});

// Commit security review, 2026-11-29: under the real Seatbelt profile a chat's Grok gets, its run can't plant a
// subagent, a command, a server file or a config in its home; Grok's own runtime files still save.
describe.skipIf(sandboxKind() !== "seatbelt")("a Grok chat's home under Seatbelt", () => {
  it("refuses a planted subagent, agent, command or server file; its runtime files still save", () => {
    const h = homes();
    const dataDir = join(h.dir, "..", "..");
    mkdirSync(dataDir, { recursive: true });
    const { paths } = grokChatHome(h.dir, { own: false, grok: h.grok, home: h.home });
    const base = {
      kind: "seatbelt" as const,
      paths: { deny: [dataDir], read: [], write: [], noWrite: [] },
      dataDir,
    };
    const sb = withPaths(base, paths);
    const home = join(h.dir, "home");
    const sh = (line: string) => {
      const r = sandboxed(sb, "/bin/sh", ["-c", line]);
      return spawnSync(r.command, r.args, { encoding: "utf8" }).status;
    };
    for (const f of [
      "subagents/x.md",
      "agents/x.md",
      "commands/x.md",
      "mcp.json",
      "config.toml",
      "AGENTS.md",
      "x.tmp",
    ])
      expect(
        sh(`mkdir -p "$(dirname '${join(home, f)}')" 2>/dev/null; echo x > '${join(home, f)}'`),
        f,
      ).not.toBe(0);
    expect(sh(`echo x > '${join(home, "installed-plugins", "registry.lock")}'`)).toBe(0);
    expect(sh(`echo x > '${join(home, "worktrees.db")}'`)).toBe(0);
  });
});
