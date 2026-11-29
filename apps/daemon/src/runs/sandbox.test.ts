import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { describe, expect, it, vi } from "vitest";
import { runEnv } from "./run-env.js";
import {
  agentConfigs,
  agentHousekeeping,
  fetchSandbox,
  gitSandbox,
  ionDenied,
  ionHousekeeping,
  launchSandbox,
  machineSandbox,
  notSandboxed,
  runSandbox,
  serverSandbox,
} from "./sandbox.js";

// The user, 2026-11-21: agents run in the OS sandbox, away from ion's own files: ion's data, config and cache folders
// are out of reach, except the run's own worktree, its skills plugin (read-only) and ion's launcher (read and run).
describe("a run's sandbox", () => {
  const o = {
    dataDir: "/h/.local/share/ion",
    configFile: "/h/.config/ion/config.toml",
    cacheDir: "/h/.cache",
  };

  it("keeps ion's folders away and lets through the run's worktree, skills and launcher", () => {
    const sb = runSandbox("seatbelt", {
      ...o,
      cwd: "/h/.local/share/ion/worktrees/c1",
      pluginDir: "/h/.local/share/ion/skills/r1",
      ionBin: "/h/.local/share/ion/bin",
      harness: "grok-build",
      env: { HOME: "/h" },
    });
    expect(sb).toEqual({
      kind: "seatbelt",
      paths: {
        deny: ["/h/.local/share/ion", "/h/.config/ion", "/h/.cache/ion"],
        read: ["/h/.local/share/ion/skills/r1", "/h/.local/share/ion/bin"],
        write: ["/h/.local/share/ion/worktrees/c1"],
        noWrite: [
          "/h/.codex",
          "/h/.claude",
          "/h/.claude.json",
          "/h/.config/opencode",
          "/h/.opencode",
          "/h/.cache/opencode",
        ],
      },
      dataDir: "/h/.local/share/ion",
    });
  });

  // Task review, 2026-11-21: a run could write another agent's config (a Grok run adding a hook to ~/.claude, a server
  // to ~/.codex/config.toml) for a later chat. Every run gets every other agent's config folder read-only; its own
  // agent's config files the adapter adds (its sessions and state it must still write).
  it("keeps every other agent's config read-only", () => {
    const env = { HOME: "/h", GROK_HOME: "/g" };
    const all = ["/h/.codex", "/h/.claude", "/h/.claude.json", "/h/.config/opencode", "/h/.opencode", "/g"];
    const cache = "/h/.cache/opencode";
    expect(agentConfigs("grok-build", env)).toEqual([...all.filter((p) => p !== "/g"), cache]);
    expect(agentConfigs("claude-code", env)).toEqual([
      ...all.filter((p) => !p.startsWith("/h/.claude")),
      cache,
    ]);
    expect(agentConfigs("fake", env)).toEqual([...all, cache]);
    const sb = runSandbox("seatbelt", { ...o, cwd: "/w", harness: "opencode", env });
    expect(sb?.paths.noWrite).toEqual([...all.filter((p) => !p.includes("opencode")), cache]);
  });

  // Final review, 2026-11-22: opencode's npm plugin cache (~/.cache/opencode) was writable from opencode's own runs:
  // a run could plant plugin code that a later opencode start loads. Read-only to every run, opencode's too.
  it("keeps opencode's plugin cache read-only to every run, opencode's own too", () => {
    const env = { HOME: "/h", XDG_CACHE_HOME: "/c" };
    expect(agentConfigs("opencode", env)).toContain("/c/opencode");
    expect(agentConfigs("grok-build", env)).toContain("/c/opencode");
    expect(agentConfigs("opencode", { HOME: "/h" })).toContain("/h/.cache/opencode");
  });

  // Task review, 2026-11-21: Codex's own process, its own stdio servers and notify run outside any sandbox, and its
  // sandbox isn't verified against escalation live yet: it gets its sandbox, but ion's word rules stay on for it.
  it("counts only ion's own sandbox as sandboxed (the word rules stay on for Codex)", () => {
    const ctx = { ...o, sandbox: "seatbelt" as const };
    const at = { cwd: "/w", harness: "x" };
    expect(launchSandbox("ion", ctx, at).sandboxed).toBe(true);
    const codex = launchSandbox("own", ctx, at);
    expect(codex.sandbox?.kind).toBe("seatbelt");
    expect(codex.sandboxed).toBeUndefined();
  });

  // Task review, 2026-11-21: with ION_HOME holding your projects (the tour, tests), denying the whole folder hid the
  // projects from git and the agents. ion's own files there are denied; the projects aren't.
  // Plan 24 Task 1: plugins live beside skills in ion's home; a run can't edit one to change what ion's hooks run.
  it("denies ion's own files in a config folder that holds projects, and the whole folder otherwise", () => {
    const home = mkdtempSync(join(tmpdir(), "ion-denied-"));
    const configFile = join(home, "config.toml");
    const at = { dataDir: join(home, "data"), configFile, cacheDir: "/c" };
    expect(ionDenied(at)).toEqual([join(home, "data"), home, "/c/ion"]);
    saveUserConfig(configFile, {
      ...DEFAULT_CONFIG,
      folders: { ...DEFAULT_CONFIG.folders, projects: join(home, "projects") },
    });
    expect(ionDenied(at)).toEqual([
      join(home, "data"),
      configFile,
      join(home, "mcp.json"),
      join(home, "skills"),
      join(home, "plugins"),
      "/c/ion",
    ]);
  });

  // Re-review, 2026-11-21: ion's servers and git kept every agent's config writable (a planted git filter wrote
  // ~/.codex/notify.sh). Both keep them read-only, as runs do.
  it("keeps every agent's config read-only for ion's servers and git", () => {
    const env = { HOME: "/h", GROK_HOME: "/g" };
    const all = ["/h/.codex", "/h/.claude", "/h/.claude.json", "/h/.config/opencode", "/h/.opencode", "/g"];
    expect(serverSandbox(o, "seatbelt", env)?.paths.noWrite).toEqual([...all, "/h/.cache/opencode"]);
    expect(gitSandbox(o, "seatbelt", env)?.paths.noWrite).toEqual([...all, "/h/.cache/opencode"]);
  });

  // Scan, 2026-11-28 (Medium): the shared git sandbox (also diffing worktrees agents write) could write the plugins'
  // scratch folder, so planted git code in a worktree could change a fetch in progress. Each fetch has its own sandbox,
  // writable only in its own folder; ion's other git never reaches it.
  it("gives each plugin fetch a sandbox of its own folder alone", () => {
    const scratch = join(dirname(o.configFile), "plugins", ".fetch");
    const one = join(scratch, "f-1");
    expect(gitSandbox(o, "seatbelt", {})?.paths.write).toEqual([join(o.dataDir, "worktrees")]);
    expect(fetchSandbox(o, one, "seatbelt", {})?.paths.write).toEqual([one]);
    expect(fetchSandbox(o, one, "seatbelt", {})?.paths.deny).toEqual(
      gitSandbox(o, "seatbelt", {})?.paths.deny,
    );
    expect(runSandbox("seatbelt", { ...o, cwd: "/p" })?.paths.write).not.toContain(one);
  });

  // The user, 2026-11-21: "Neither available: the run still starts", Settings says "Not sandboxed", logged once.
  it("is none where the computer has no sandbox, said once in the daemon's log", () => {
    expect(runSandbox("none", { ...o, cwd: "/p" })).toBeUndefined();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(machineSandbox("none")).toBe("none");
    expect(machineSandbox("none")).toBe("none");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("not sandboxed");
    warn.mockRestore();
  });

  // The user, 2026-11-21: Settings → Agents shows "Not sandboxed" where an agent's chats run without a sandbox.
  it("says an agent isn't sandboxed on a computer without one, or when it starts no process ion can wrap", () => {
    expect(notSandboxed("ion", "seatbelt")).toBe(false);
    expect(notSandboxed("own", "bwrap")).toBe(false);
    expect(notSandboxed("ion", "none")).toBe(true);
    expect(notSandboxed("own", "none")).toBe(true);
    expect(notSandboxed(undefined, "seatbelt")).toBe(true);
  });

  // The user, 2026-11-21: daemon.json can't be read from a run, so ion's port reaches the CLI in its env.
  it("gives a run ion's port beside its key", () => {
    expect(runEnv({ chatId: "c1", cliKey: "k" }, undefined, 4321)).toEqual({
      ION_CHAT: "c1",
      ION_RUN_KEY: "k",
      ION_PORT: "4321",
    });
  });
});

// Grok live sandbox eval, 2026-11-29: every Grok chat start wrote its plugin list's lock and ion asked about it; with
// opencode's models list refresh, each agent's own housekeeping is listed by exact name, per agent, in its folders.
describe("each agent's own housekeeping", () => {
  it("names exact files in that agent's own folders, where its env puts them", () => {
    const env = { HOME: "/nowhere-home", GROK_HOME: "/nowhere-grok", XDG_CACHE_HOME: "/nowhere-cache" };
    const q = agentHousekeeping(env);
    const grok = q.find((x) => x.agent === "grok-build");
    expect(grok?.dir).toBe("/nowhere-grok/installed-plugins");
    expect(grok?.name.test("registry.lock")).toBe(true);
    expect(grok?.name.test("registry.json")).toBe(false);
    // Grok live sandbox eval (second), 2026-11-29: Grok runs your Claude Code plugins' hooks, and the security
    // guidance hook's log and state in ~/.claude/security asked in every Grok chat; refused quietly, exact names.
    const sec = q.find((x) => x.agent === "grok-build" && x.dir.endsWith("/security"));
    expect(sec?.dir).toBe("/nowhere-home/.claude/security");
    for (const f of [
      "log.txt",
      "log.txt.1",
      "security_warnings_state_01a227dd-488f-74c0-b976-200401b92a8b.lock",
    ])
      expect(sec?.name.test(f), f).toBe(true);
    expect(sec?.name.test("settings.json")).toBe(false);
    expect(sec?.name.test("hooks.sh")).toBe(false);
    const oc = q.find((x) => x.agent === "opencode");
    expect(oc?.dir).toBe("/nowhere-cache/opencode");
    expect(oc?.name.test("models.json.1.2.tmp")).toBe(true);
    expect(oc?.name.test("package.json")).toBe(false);
  });
});

// The user, 2026-11-29: every chat logged "tried to reach ion's files: not allowed" for harmless refusals: opencode and
// git reading other chats' worktrees (the repo's worktree list), opencode writing ion's own config for it, Grok's temp
// files at its run home's top and a terminal's hook writing there. Still refused, never logged; anything else logs.
describe("ion's own folders' expected refusals", () => {
  const s = ionHousekeeping({ dataDir: "/h/data", cacheDir: "/h/.cache" });
  const silent = (op: "read" | "write", p: string) => s.some((x) => x.op === op && x.path.test(p));
  it("names exact paths, by operation", () => {
    expect(silent("read", "/h/data/worktrees/chat-2/src/a.ts")).toBe(true);
    expect(silent("read", "/h/data/worktrees/chat-2/.git")).toBe(true);
    // git walks up from another worktree's path: the folders holding the worktrees, themselves only.
    expect(silent("read", "/h/data")).toBe(true);
    expect(silent("read", "/h")).toBe(true);
    expect(silent("read", "/")).toBe(false);
    expect(silent("write", "/h/data/worktrees/chat-2/src/a.ts")).toBe(false);
    expect(silent("write", "/h/.cache/ion/opencode/0123456789ab-own/opencode/opencode.json")).toBe(true);
    expect(silent("write", "/h/.cache/ion/opencode/default-own/opencode/opencode.json")).toBe(true);
    expect(silent("write", "/h/.cache/ion/opencode/0123456789ab-own/opencode/plugin.js")).toBe(false);
    const home = "/h/data/scratch/agent-homes/run_1/home";
    expect(silent("write", `${home}/.4242.3.tmp`)).toBe(true);
    expect(silent("write", `${home}/settings_cache.json.tmp.ab12`)).toBe(true);
    expect(silent("write", `${home}/hooks/cmux-session.json`)).toBe(true);
    expect(silent("write", `${home}/config.toml`)).toBe(false);
    expect(silent("write", `${home}/hooks/gate.sh`)).toBe(false);
    expect(silent("read", "/h/data/daemon.json")).toBe(false);
    expect(silent("read", "/h/data/worktrees-x/a")).toBe(false);
  });
});
