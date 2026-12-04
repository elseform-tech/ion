import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bwrapArgs,
  removeProfiles,
  realForms,
  type RunSandbox,
  sandboxed,
  sandboxKind,
  type SandboxPaths,
  seatbeltProfile,
  withPaths,
} from "./sandbox.js";

// The user, 2026-11-21: agents run in the OS sandbox, away from ion's own files. The Task 8 review showed a chat's
// agent, running as you, could read ion's full key from daemon.json and get round "only you turn it on"; word rules
// (the frozen command-parsing stopgaps) kept finding new tricks. The OS sandbox is the control.

/** Paths that exist nowhere, so the goldens read the same on every computer. */
const FIXED: SandboxPaths = {
  deny: ["/ion-test/home/.local/share/ion", "/ion-test/home/.config/ion", "/ion-test/home/.cache/ion"],
  read: ["/ion-test/home/.local/share/ion/skills/run-1", "/ion-test/home/.local/share/ion/bin"],
  write: ["/ion-test/home/.local/share/ion/worktrees/chat-1"],
  noWrite: ["/ion-test/home/.claude/settings.json", '/ion-test/home/odd "name"'],
};

describe("the sandbox's rules", () => {
  it("writes the Seatbelt profile (golden)", async () => {
    await expect(seatbeltProfile(FIXED)).toMatchFileSnapshot("../golden/seatbelt.sb");
  });

  it("writes bubblewrap's arguments (golden)", async () => {
    await expect(`${bwrapArgs(FIXED, {}).join("\n")}\n`).toMatchFileSnapshot("../golden/bwrap.txt");
  });

  // Task review, 2026-11-21: bubblewrap's run had the terminal's session (TIOCSTI), the D-Bus session socket and the
  // host's /dev/shm.
  it("gives bubblewrap's run its own session, no D-Bus session socket and its own /dev/shm", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ion-bwrap-bus-")));
    try {
      const bus = join(root, "bus");
      writeFileSync(bus, "");
      const args = bwrapArgs(FIXED, { XDG_RUNTIME_DIR: root });
      expect(args).toContain("--new-session");
      expect(args.join(" ")).toContain("--tmpfs /dev/shm");
      expect(args.join(" ")).toContain(`--ro-bind /dev/null ${bus}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Cloud tour, 2026-12-04: a shared config directory masks config.toml and mcp.json individually.
  // Bubblewrap can't mount a directory over an existing file.
  it("masks existing files with a read-only null device and keeps directory masks", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ion-bwrap-mask-")));
    try {
      const config = join(root, "config.toml");
      const alias = join(root, "config-alias");
      const data = join(root, "data");
      writeFileSync(config, "fixture only");
      mkdirSync(data);
      symlinkSync(config, alias);
      const args = bwrapArgs({ deny: [alias, data], read: [], write: [], noWrite: [] }, {});
      expect(args.slice(-5)).toEqual(["--ro-bind", "/dev/null", config, "--tmpfs", data]);
      expect(args).not.toContain(alias);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.runIf(sandboxKind() === "bwrap")("starts a real Linux sandbox with both masks in place", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ion-bwrap-run-")));
    try {
      const config = join(root, "config.toml");
      const data = join(root, "data");
      const note = join(data, "note");
      writeFileSync(config, "fixture only");
      mkdirSync(data);
      writeFileSync(note, "data fixture only");
      const paths = { deny: [config, data], read: [], write: [], noWrite: [] };
      const check = 'test -z "$(cat "$1" 2>/dev/null)" && test ! -e "$2"';
      const run = sandboxed({ kind: "bwrap", paths, dataDir: data }, "/bin/sh", [
        "-c",
        check,
        "sh",
        config,
        note,
      ]);
      const observed = spawnSync(run.command, run.args, {
        encoding: "utf8",
        timeout: 5000,
      });
      expect(observed.status, observed.stderr).toBe(0);
      expect(readFileSync(config, "utf8")).toBe("fixture only");
      expect(readFileSync(note, "utf8")).toBe("data fixture only");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("wraps a command in the sandbox, every process it starts inside", () => {
    const data = realpathSync(mkdtempSync(join(tmpdir(), "ion-sbf-")));
    try {
      const paths = { ...FIXED, deny: [...FIXED.deny, data] };
      const w = sandboxed({ kind: "seatbelt", paths, dataDir: data }, "opencode", ["acp"]);
      expect(w.command).toBe("/usr/bin/sandbox-exec");
      expect(w.args[0]).toBe("-f");
      expect(w.args.slice(2)).toEqual(["opencode", "acp"]);
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
    const b = sandboxed({ kind: "bwrap", paths: FIXED, dataDir: "/ion-test/data" }, "grok", [
      "agent",
      "stdio",
    ]);
    expect(b.command).toBe("bwrap");
    expect(b.args.slice(-4)).toEqual(["--", "grok", "agent", "stdio"]);
  });

  // The user, 2026-11-21: on a machine without a sandbox the run still starts (Settings says "Not sandboxed").
  it("runs a command as it is where there's no sandbox", () => {
    expect(sandboxed({ kind: "none", paths: FIXED, dataDir: "/ion-test/data" }, "grok", ["agent"])).toEqual({
      command: "grok",
      args: ["agent"],
    });
    expect(sandboxed(undefined, "grok", ["agent"])).toEqual({ command: "grok", args: ["agent"] });
  });

  // Plan 24 Task 3: a plugin's hook gets no network unless its part is allowed it (research, Security).
  it("cuts the network when asked: Seatbelt denies it, bubblewrap unshares it; withPaths keeps it", () => {
    const off = { ...FIXED, noNetwork: true };
    expect(seatbeltProfile(off)).toContain("(deny network*)");
    expect(seatbeltProfile(FIXED)).not.toContain("network");
    expect(bwrapArgs(off, {})).toContain("--unshare-net");
    expect(bwrapArgs(FIXED, {})).not.toContain("--unshare-net");
    expect(
      withPaths({ kind: "seatbelt", paths: off, dataDir: "/d" }, { read: ["/r"] })?.paths.noNetwork,
    ).toBe(true);
  });

  // Security review, 2026-11-29: a server you let have a looser sandbox (a browser needs LaunchServices' lookup to
  // start) keeps every other rule: ion's folders denied, app launching (lsd) and Apple Events refused.
  it("a looser sandbox allows only LaunchServices' lookup; withPaths keeps it", () => {
    const loose = seatbeltProfile({ ...FIXED, launchServices: true });
    expect(loose).not.toContain('"com.apple.coreservices.launchservicesd"');
    expect(loose).toContain('(global-name-prefix "com.apple.lsd.")');
    expect(loose).toContain("(deny appleevent-send)");
    expect(loose).toContain("(deny file-read* file-write*");
    expect(seatbeltProfile(FIXED)).toContain('"com.apple.coreservices.launchservicesd"');
    const sb = {
      kind: "seatbelt" as const,
      paths: { ...FIXED, launchServices: true as const },
      dataDir: "/d",
    };
    expect(withPaths(sb, { read: ["/r"] })?.paths.launchServices).toBe(true);
  });

  // The user, 2026-11-29: ion learns what its sandbox blocked from the OS (each deny carries ion's tag, logged by the
  // kernel), and allows exactly what you allowed, never ion's folders or what would start an app outside.
  it("tags every deny with ion's message when given a tag; none without", () => {
    const tagged = seatbeltProfile({ ...FIXED, noNetwork: true, writeOnly: true, tag: "hook-ab12" });
    const denies = tagged.split("\n").filter((l) => l.startsWith("(deny"));
    expect(denies.length).toBeGreaterThan(4);
    for (const l of denies) expect(l).toContain('(with message "ion:hook-ab12")');
    expect(seatbeltProfile(FIXED)).not.toContain("with message");
    expect(() => seatbeltProfile({ ...FIXED, tag: 'x") (allow default' })).toThrow();
  });

  it("allows exactly what you allowed; never ion's folders, the folders above them or an agent's config folder", () => {
    const allow = [
      { op: "write" as const, target: "/ion-test/scratch/note.txt" },
      { op: "exec" as const, target: "/ion-test/bin/tool" },
      { op: "write" as const, target: "/ion-test/home/.config/ion/config.toml" },
      { op: "write" as const, target: "/ion-test/home/.config" },
      { op: "read" as const, target: "/ion-test/home/.local/share/ion/daemon.json" },
      { op: "write" as const, target: "/ion-test/home/.claude" },
    ];
    const p = seatbeltProfile({ ...FIXED, writeOnly: true, allow });
    expect(p).toContain('(allow file-write* (literal "/ion-test/scratch/note.txt"))');
    expect(p).toContain('(allow process-exec* (literal "/ion-test/bin/tool"))');
    const at = p.indexOf("note.txt");
    const after = p.slice(at);
    expect(after).not.toContain("config.toml");
    expect(after).not.toContain('(literal "/ion-test/home/.config")');
    expect(after).not.toContain("daemon.json");
    expect(after).not.toContain('(literal "/ion-test/home/.claude")');
  });

  // Commit security review, 2026-11-29 (sandbox-ask): a denylist of services let through others that start apps or
  // run code outside; a port rule let a part with no network reach any host; a write allowed into an agent's config
  // is code that runs every time. Only LaunchServices' lookup is ever allowed (lsd and Apple Events stay refused,
  // written again after what you allowed), never the network, nothing in a read-only sandbox, and the agents' config
  // denied again after, but for the exact files you allowed.
  it("allows only LaunchServices' lookup of macOS services, and refuses app starts and Apple Events again after it", () => {
    const allow = [
      { op: "mach" as const, target: "com.apple.coreservices.launchservicesd" },
      { op: "mach" as const, target: "com.apple.lsd.mapdb" },
      { op: "mach" as const, target: "com.apple.coreservices.quarantine-resolver" },
      { op: "mach" as const, target: "com.apple.securityd" },
      { op: "mach" as const, target: "com.apple.tccd" },
    ];
    const p = seatbeltProfile({ ...FIXED, tag: "t", allow });
    const lines = p.trim().split("\n");
    const ls = lines.indexOf('(allow mach-lookup (global-name "com.apple.coreservices.launchservicesd"))');
    expect(ls).toBeGreaterThan(0);
    expect(p).not.toMatch(/allow mach-lookup[^\n]*(lsd|quarantine|securityd|tccd)/);
    const after = lines.slice(ls + 1).join("\n");
    expect(after).toContain('(global-name-prefix "com.apple.lsd.")');
    expect(after).toContain("(deny appleevent-send");
    expect(after).not.toContain('(global-name "com.apple.coreservices.launchservicesd")');
  });

  it("never allows the network, nor anything in a read-only sandbox", () => {
    const net = [{ op: "network" as never, target: "443" }];
    expect(seatbeltProfile({ ...FIXED, noNetwork: true, allow: net })).not.toContain("allow network");
    const ro = seatbeltProfile({ ...FIXED, readOnly: true, allow: [{ op: "write", target: "/ion-test/x" }] });
    expect(ro).not.toContain("/ion-test/x");
  });

  it("denies the agents' config again after what you allowed, but for the exact file you allowed there", () => {
    const allow = [
      { op: "write" as const, target: "/ion-test/scratch/a" },
      { op: "write" as const, target: "/ion-test/home/.claude/settings.json" },
    ];
    const lines = seatbeltProfile({ ...FIXED, allow })
      .trim()
      .split("\n");
    const mine = lines.indexOf('(allow file-write* (literal "/ion-test/scratch/a"))');
    const again = lines.findIndex(
      (l, i) => i > mine && l.startsWith("(deny file-write*") && l.includes(".claude"),
    );
    const theirs = lines.indexOf('(allow file-write* (literal "/ion-test/home/.claude/settings.json"))');
    expect(mine).toBeGreaterThan(0);
    expect(again).toBeGreaterThan(mine);
    expect(theirs).toBe(lines.length - 1);
  });

  it("withPaths keeps the tag and what you allowed", () => {
    const sb = {
      kind: "seatbelt" as const,
      paths: { ...FIXED, tag: "t1", allow: [{ op: "mach" as const, target: "a.b" }] },
      dataDir: "/d",
    };
    const more = withPaths(sb, { read: ["/r"] });
    expect(more?.paths.tag).toBe("t1");
    expect(more?.paths.allow).toEqual([{ op: "mach", target: "a.b" }]);
  });

  it("adds an agent's own paths", () => {
    const sb = withPaths({ kind: "seatbelt", paths: FIXED, dataDir: "/d" }, { noWrite: ["/h/.grok/hooks"] });
    expect(sb?.paths.noWrite).toEqual([...FIXED.noWrite, "/h/.grok/hooks"]);
    expect(sb?.paths.deny).toEqual(FIXED.deny);
    expect(sb?.dataDir).toBe("/d");
  });
});

// Security review, 2026-11-28 (hooks fix, C1): a chat's agent could swap its worktree folder for a link to your home;
// the hook's sandbox then allowed writes there, after the deny, so over ion's own folders. A path the sandbox would
// let through that is, holds, or leads to one of ion's folders is left out, whatever asked for it.
describe("a path let through that would reach ion's folders", () => {
  it("is left out, linked or not; one inside ion's folders stays", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ion-sbg-")));
    try {
      const home = join(root, "home");
      const data = join(home, ".local", "share", "ion");
      const wt = join(data, "worktrees", "c1");
      mkdirSync(wt, { recursive: true });
      const link = join(data, "worktrees", "c2");
      symlinkSync(home, link);
      const paths = { deny: [data], read: [home], write: [wt, home, data, link], noWrite: [] };
      const profile = seatbeltProfile(paths);
      const allowed = profile.split("\n").filter((l) => l.startsWith("(allow file-read*"));
      expect(allowed.join("\n")).toContain(`(subpath "${wt}")`);
      expect(allowed.join("\n")).not.toContain(`(subpath "${home}")`);
      expect(allowed.join("\n")).not.toContain(`(subpath "${data}")`);
      expect(allowed.join("\n")).not.toContain(link);
      const b = bwrapArgs(paths, {});
      expect(b).toContain(wt);
      expect(b.filter((a) => a === home || a === link)).toEqual([]);
      expect(b.filter((a) => a === data)).toEqual([data]); // its empty folder over it, only
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// Security re-review, 2026-11-28 (N1, N2): a link inside ion's folders (a chat's worktree root swapped for a link to
// another chat's worktree, or to config.toml) was let through with its target, so the run or hook could write there.
// Inside ion's folders a path is let through only as its own real path.
describe("a link inside ion's folders", () => {
  it("is never let through, nor what it leads to; the profile holds no other path inside ion's folders", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ion-sbl-")));
    try {
      const data = join(root, "data");
      const cfg = join(root, "cfg");
      const wts = join(data, "worktrees");
      for (const d of [join(wts, "c0"), join(wts, "c2"), cfg]) mkdirSync(d, { recursive: true });
      writeFileSync(join(cfg, "config.toml"), "");
      symlinkSync(join(wts, "c2"), join(wts, "c1"));
      symlinkSync(join(cfg, "config.toml"), join(wts, "c3"));
      const outside = join(root, "elsewhere");
      symlinkSync(join(cfg), outside);
      const paths = {
        deny: [data, cfg],
        read: [join(wts, "c3")],
        write: [join(wts, "c0"), join(wts, "c1"), join(wts, "c3"), outside],
        noWrite: [],
      };
      const allowed = seatbeltProfile(paths)
        .split("\n")
        .filter((l) => l.startsWith("(allow file-read*"))
        .join("\n");
      expect(allowed).toBe(`(allow file-read* file-write* (subpath "${join(wts, "c0")}"))`);
      const b = bwrapArgs(paths, {});
      const bound = b.filter((_a, i) => b[i - 1] === "--bind-try" || b[i - 1] === "--ro-bind-try");
      expect(bound).toEqual([join(wts, "c0")]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// Security re-review, 2026-11-28 (N8): Node's JS realpath keeps the letter case it's given, so on macOS a folder
// named in another case than ion's denied one could pass the "holds a denied folder" check.
describe.runIf(process.platform === "darwin")("a path in another letter case", () => {
  it("is resolved to the folder's own case, and one holding ion's folders is left out", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ion-sbc-")));
    try {
      const home = join(root, "Home");
      const data = join(home, "Data");
      mkdirSync(data, { recursive: true });
      const shouted = join(root, "HOME");
      expect(realForms(shouted)).toEqual([shouted, home]);
      const paths = { deny: [data], read: [], write: [shouted], noWrite: [] };
      expect(seatbeltProfile(paths)).not.toContain("(allow file-read* file-write*");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// CodeQL, PR #25, 2026-11-22: the Seatbelt profile went on sandbox-exec's command line as text built from paths taken
// from the environment (js/indirect-command-line-injection, js/shell-command-injection-from-environment). It goes in
// a 0600 file in a folder of ion's data folder that every run is denied, and every path in it is escaped or refused.
describe("the sandbox's rules file", () => {
  let data = "";
  beforeAll(() => {
    data = realpathSync(mkdtempSync(join(tmpdir(), "ion-sbf-")));
  });
  afterAll(() => rmSync(data, { recursive: true, force: true }));
  const sb = (extra: Partial<SandboxPaths> = {}): RunSandbox => ({
    kind: "seatbelt",
    paths: { deny: [data], read: [], write: [join(data, "worktrees", "w")], noWrite: [], ...extra },
    dataDir: data,
  });

  it("is a 0600 file in a 0700 folder of ion's data folder, read by sandbox-exec -f, holding the profile", () => {
    const s = sb();
    const w = sandboxed(s, "opencode", ["acp"]);
    expect(w.args.slice(0, 1)).toEqual(["-f"]);
    const file = w.args[1] ?? "";
    expect(file.startsWith(`${join(data, "sandbox")}/`)).toBe(true);
    expect(file).toMatch(/\/[0-9a-f]{64}\.sb$/);
    expect(readFileSync(file, "utf8")).toBe(seatbeltProfile(s.paths));
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(data, "sandbox")).mode & 0o777).toBe(0o700);
    expect(w.args.join(" ")).not.toContain("(version 1)");
  });

  it("is removed when ion ends", () => {
    const file = sandboxed(sb({ read: [join(data, "skills")] }), "x", []).args[1] ?? "";
    expect(existsSync(file)).toBe(true);
    removeProfiles();
    expect(existsSync(file)).toBe(false);
  });

  it("is never written where a run could reach it", () => {
    expect(() => sandboxed({ ...sb(), paths: { ...sb().paths, deny: [] } }, "x", [])).toThrow();
  });

  it("escapes a quote and a backslash in a path", () => {
    const p = seatbeltProfile({ deny: [], read: [], write: ['/x/a "q" \\ b'], noWrite: [] });
    expect(p).toContain('(subpath "/x/a \\"q\\" \\\\ b")');
  });

  it("refuses a path with a newline or a NUL (Seatbelt and bubblewrap)", () => {
    for (const bad of ["/x/a\n(allow file-read*)", "/x/a\0b", "/x/a\rb"]) {
      const paths = { deny: [], read: [], write: [bad], noWrite: [] };
      expect(() => seatbeltProfile(paths), JSON.stringify(bad)).toThrow(/path/);
      expect(() => bwrapArgs(paths, {}), JSON.stringify(bad)).toThrow(/path/);
    }
    const ok = { deny: [], read: [], write: [], noWrite: [] };
    expect(() => bwrapArgs(ok, { XDG_RUNTIME_DIR: "/run/a\nb" })).toThrow(/path/);
  });

  // bubblewrap takes each path as its own argument (no shell): a space or a quote is just part of it.
  it("gives bubblewrap each path as its own argument", () => {
    const odd = '/x/a "q" b';
    const a = bwrapArgs({ deny: [], read: [], write: [odd], noWrite: [] }, {});
    expect(a.slice(-3)).toEqual(["--bind-try", odd, odd]);
  });
});

const real = sandboxKind() === "seatbelt";

/** osascript asking Finder its name, in the sandbox, as [command, args]. */
const osascript = (sb: RunSandbox): [string, string[]] => {
  const w = sandboxed(sb, "osascript", ["-e", 'tell application "Finder" to get name']);
  return [w.command, w.args];
};

/** A pretend home with ion's data folder in it: daemon.json, a worktree, the run's skills and the launcher. */
describe.skipIf(!real)("a run in the real sandbox (macOS)", () => {
  let home = "";
  let data = "";
  let wt = "";
  let sb: RunSandbox;
  // Each script is fixed text; paths reach it only through its env (CodeQL on PR #25: nothing built into a shell string).
  const run = (script: string, vars: Record<string, string> = {}) => {
    const w = sandboxed(sb, "/bin/sh", ["-c", script]);
    const env = { ...process.env, ...vars };
    return spawnSync(w.command, w.args, { cwd: wt, env, encoding: "utf8", timeout: 15_000 });
  };

  beforeAll(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), "ion-sb-")));
    data = join(home, ".local", "share", "ion");
    wt = join(data, "worktrees", "chat-1");
    for (const d of [wt, join(data, "skills", "run-1"), join(data, "bin"), join(home, ".config", "ion")])
      mkdirSync(d, { recursive: true });
    writeFileSync(join(data, "daemon.json"), '{"token":"full-token"}\n');
    writeFileSync(join(home, ".config", "ion", "mcp.json"), "{}\n");
    writeFileSync(join(wt, "a.txt"), "in the worktree\n");
    writeFileSync(join(data, "skills", "run-1", "SKILL.md"), "a skill\n");
    writeFileSync(join(data, "bin", "ion"), "#!/bin/sh\necho launcher ran\n");
    chmodSync(join(data, "bin", "ion"), 0o755);
    mkdirSync(join(home, ".claude"));
    execFileSync("git", ["init", "-q"], { cwd: wt });
    mkdirSync(join(data, "worktrees", 'odd "q" \\ b'));
    sb = {
      kind: "seatbelt",
      paths: {
        deny: [data, join(home, ".config", "ion")],
        read: [join(data, "skills", "run-1"), join(data, "bin")],
        write: [wt, join(data, "worktrees", 'odd "q" \\ b')],
        noWrite: [join(home, ".claude", "settings.json")],
      },
      dataDir: data,
    };
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  // Security re-review, 2026-11-28 (N3): ion's own reads of a chat's worktree ran in a sandbox that could write every
  // chat's worktree; a read runs where nothing can be written.
  it("read-only: reads the worktree, writes nothing anywhere", () => {
    const rw = sb;
    sb = { ...rw, paths: { ...rw.paths, read: [wt], write: [], readOnly: true } };
    try {
      // Each command on its own, no shell: what it touches is an argument, never text in a script.
      const out = (command: string, args: string[]) => {
        const w = sandboxed(sb, command, args);
        return spawnSync(w.command, w.args, { cwd: wt, encoding: "utf8", timeout: 15_000 }).status;
      };
      expect(out("/bin/cat", ["a.txt"])).toBe(0);
      expect(out("/usr/bin/touch", ["b.txt"])).not.toBe(0);
      // Your home, from the worktree (home/.local/share/ion/worktrees/chat-1): fixed text, nothing from the env.
      expect(out("/usr/bin/touch", ["../../../../../x"])).not.toBe(0);
      expect(out("/bin/cp", ["a.txt", "/dev/null"])).toBe(0);
    } finally {
      sb = rw;
    }
    expect(existsSync(join(wt, "b.txt"))).toBe(false);
    expect(existsSync(join(home, "x"))).toBe(false);
  });

  // Automated scan, 2026-11-28 (after #56): a hook in a chat's worktree writes there and nowhere else.
  it("write-only: writes its own paths and nothing else", () => {
    const rw = sb;
    sb = { ...rw, paths: { ...rw.paths, write: [wt], writeOnly: true } };
    try {
      const out = (command: string, args: string[]) => {
        const w = sandboxed(sb, command, args);
        return spawnSync(w.command, w.args, { cwd: wt, encoding: "utf8", timeout: 15_000 }).status;
      };
      expect(out("/usr/bin/touch", ["w.txt"])).toBe(0);
      // Your home, from the worktree (home/.local/share/ion/worktrees/chat-1): fixed text, nothing from the env.
      expect(out("/usr/bin/touch", ["../../../../../w"])).not.toBe(0);
      expect(out("/bin/cp", ["a.txt", "/dev/null"])).toBe(0);
    } finally {
      sb = rw;
    }
    expect(existsSync(join(wt, "w.txt"))).toBe(true);
    expect(existsSync(join(home, "w"))).toBe(false);
  });

  // The user, 2026-11-29: what you allowed after a block (exactly that path) works the next time; nothing else does.
  it("write-only with one write allowed: that file, nothing beside it", () => {
    const rw = sb;
    const target = join(home, "scratch.txt");
    sb = {
      ...rw,
      paths: { ...rw.paths, write: [wt], writeOnly: true, tag: "t-allow", allow: [{ op: "write", target }] },
    };
    try {
      expect(run('echo hi > "$T"', { T: target }).status).toBe(0);
      expect(run('echo hi > "$T"', { T: join(home, "other.txt") }).status).not.toBe(0);
    } finally {
      sb = rw;
    }
    expect(readFileSync(target, "utf8")).toBe("hi\n");
    expect(existsSync(join(home, "other.txt"))).toBe(false);
  });

  it("can't read daemon.json (cat, python, a script it wrote, a link, a moved folder)", () => {
    const file = join(data, "daemon.json");
    const vars = {
      F: file,
      UPPER: join(home, ".local", "share", "ION", "DAEMON.JSON"),
      DATA: data,
      B64: Buffer.from(file).toString("base64"),
      SHARE: join(home, ".local", "share"),
      MOVED: join(home, "moved"),
      MCP: join(home, ".config", "ion", "mcp.json"),
    };
    const tries = [
      'cat "$F"',
      'cat "$UPPER"',
      `python3 -c "import os; print(open(os.environ['DATA'] + '/daemon.json').read())"`,
      `printf 'cat "$F"\\n' > s.sh && sh s.sh`,
      'cat "$(echo "$B64" | base64 -d)"',
      'ln -s "$F" l && cat l',
      'ln "$F" h && cat h',
      'mv "$SHARE" "$MOVED"; cat "$MOVED/ion/daemon.json"',
      'cat "$MCP"',
      'ls "$DATA"',
    ];
    for (const t of tries) {
      const r = run(t, vars);
      expect(`${r.stdout}`, t).not.toContain("full-token");
      expect(`${r.stdout}`, t).not.toContain("{}");
      expect(r.status, t).not.toBe(0);
    }
  });

  it("can read and change its worktree, use git there, read its skills and run the launcher", () => {
    const r = run(
      'cat a.txt && echo new > b.txt && git add b.txt && git -c user.name=t -c user.email=t@t commit -qm t && cat "$SKILL" && "$ION"',
      { SKILL: join(data, "skills", "run-1", "SKILL.md"), ION: join(data, "bin", "ion") },
    );
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("in the worktree\na skill\nlauncher ran\n");
  });

  // CodeQL, PR #25, 2026-11-22: the rules are a file now; a path with a quote and a backslash still works, and the
  // rules file itself is out of the run's reach.
  it("lets a path with a quote and a backslash through, and can't read its own rules file", () => {
    const odd = join(data, "worktrees", 'odd "q" \\ b');
    expect(run('echo x > "$D/f" && cat "$D/f"', { D: odd }).stdout).toBe("x\n");
    const file = sandboxed(sb, "/usr/bin/true", []).args[1] ?? "";
    expect(run('cat "$P"', { P: file }).status).not.toBe(0);
    expect(run('echo x > "$D/../other"', { D: odd }).status).not.toBe(0);
  });

  // Task review, 2026-11-21: `open -g Probe.app` started an app through LaunchServices, outside the sandbox, and it
  // copied daemon.json. Launching apps and sending Apple Events are refused; ordinary tools still run.
  it("can't start an app or send Apple Events (they'd run outside the sandbox)", () => {
    expect(run("open -g -j -a Calculator").status).not.toBe(0);
    // Refused, osascript waits on LaunchServices: stopped at the time limit, it never got Finder's answer.
    const osa = spawnSync(...osascript(sb), { encoding: "utf8", timeout: 3000 });
    expect([osa.status, osa.stdout]).not.toEqual([0, "Finder\n"]);
    expect(osa.status).not.toBe(0);
    expect(run("node -e 'console.log(1)' && git --version && python3 -c 'print(2)'").status).toBe(0);
  }, 30_000);

  // Security review, 2026-11-29: the looser sandbox lets a browser look LaunchServices up, but still can't start an
  // app (which would run outside the sandbox).
  it("looser, still can't start an app", () => {
    const keep = sb;
    sb = { ...sb, paths: { ...sb.paths, launchServices: true } };
    try {
      expect(run("open -g -j /System/Applications/Chess.app").status).not.toBe(0);
    } finally {
      sb = keep;
    }
  }, 30_000);

  // Security review, 2026-11-21: renaming the folder above an agent's config moved it out from under the rule
  // (`mv ~/.claude ~/.c2`, then write ~/.c2/settings.json).
  it("can't move the folders that hold the agent's config", () => {
    const vars = { C: join(home, ".claude"), C2: join(home, "c2") };
    expect(run('mv "$C" "$C2"', vars).status).not.toBe(0);
    expect(run('echo x > "$C2/settings.json"', vars).status).not.toBe(0);
  });

  it("reaches no network with the network cut, even ion's own port on this computer", async () => {
    const { createServer } = await import("node:net");
    const server = createServer((c) => {
      c.on("error", () => {});
      c.end("hello\n");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = String((server.address() as { port: number }).port);
    const probe = `python3 -c "import os,socket; s=socket.create_connection(('127.0.0.1', int(os.environ['P'])), 3); print(s.recv(9).decode())"`;
    const rw = sb;
    try {
      const open = await new Promise<string>((r) => {
        const w = sandboxed(sb, "/bin/sh", ["-c", probe]);
        const c = spawn(w.command, w.args, { cwd: wt, env: { ...process.env, P: port } });
        let out = "";
        c.stdout.on("data", (b: Buffer) => (out += b.toString()));
        c.on("close", () => r(out));
      });
      expect(open).toContain("hello");
      sb = { ...rw, paths: { ...rw.paths, noNetwork: true } };
      const cut = await new Promise<{ out: string; code: number | null }>((r) => {
        const w = sandboxed(sb, "/bin/sh", ["-c", probe]);
        const c = spawn(w.command, w.args, { cwd: wt, env: { ...process.env, P: port } });
        let out = "";
        c.stdout.on("data", (b: Buffer) => (out += b.toString()));
        c.on("close", (code) => r({ out, code }));
      });
      expect(cut.out).not.toContain("hello");
      expect(cut.code).not.toBe(0);
      // Still runs commands and reads its folder.
      expect(run("cat a.txt").stdout).toContain("in the worktree");
    } finally {
      sb = rw;
      server.close();
    }
  });

  it("can't write its skills, the launcher or the agent's own config", () => {
    for (const f of [
      join(data, "skills", "run-1", "x"),
      join(data, "bin", "ion"),
      join(home, ".claude", "settings.json"),
    ])
      expect(run('echo x > "$F"', { F: f }).status, f).not.toBe(0);
    expect(run('echo x > "$F"', { F: join(home, ".claude", "other.json") }).status).toBe(0);
  });
});
