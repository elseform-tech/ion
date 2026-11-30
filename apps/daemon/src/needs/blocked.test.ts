import { describe, expect, it } from "vitest";
import { itemsOf, itemsText } from "./blocked.js";

// The user, 2026-11-29: one question for anything ion's sandbox blocks, listing exactly what was blocked; ion's own
// folders (data, vault, config, cache) are never offered, shown as "tried to reach ion's files: not allowed".

const where = {
  home: "/Users/me",
  ion: ["/Users/me/.local/share/ion", "/Users/me/.config/ion", "/Users/me/.cache/ion"],
  noWrite: ["/Users/me/.claude", "/Users/me/.codex"],
};
const BROWSERS = "a browser needs it to start; starting apps stays refused";
const d = (op: string, target: string) => ({ tag: "t", process: "sh", op, target });

describe("what the sandbox blocked, as items", () => {
  it("turns each denial into one plain item, deduped", () => {
    const r = itemsOf(
      [
        d("file-write-create", "/Users/me/notes/a.txt"),
        d("file-write-data", "/Users/me/notes/a.txt"),
        d("file-write-unlink", "/var/x"),
        d("file-read-data", "/Users/me/secret.txt"),
        d("mach-lookup", "com.apple.coreservices.launchservicesd"),
        d("process-exec*", "/usr/local/bin/tool"),
      ],
      where,
    );
    expect(r.offer).toEqual([
      { op: "write", target: "/Users/me/notes/a.txt" },
      { op: "write", target: "/var/x" },
      { op: "read", target: "/Users/me/secret.txt" },
      { op: "mach", target: "com.apple.coreservices.launchservicesd", benign: BROWSERS },
      { op: "exec", target: "/usr/local/bin/tool" },
    ]);
    expect(r.refused).toEqual([]);
    expect(itemsText(r.offer, where)).toBe(
      "write to ~/notes/a.txt, write to /var/x, read ~/secret.txt, use macOS service " +
        "com.apple.coreservices.launchservicesd, start /usr/local/bin/tool",
    );
  });

  // Commit security review, 2026-11-29: only LaunchServices' lookup of macOS services, never the network; a write
  // into an agent's config is only ever your click.
  it("never offers another macOS service or the network; an agent's settings are risky", () => {
    const r = itemsOf(
      [
        d("mach-lookup", "com.apple.securityd"),
        d("network-outbound", "remote:*:443"),
        d("network-bind", "local:*:8080"),
        d("file-write-create", "/Users/me/.codex/config.toml"),
      ],
      where,
    );
    expect(r.refused.map((x) => x.text)).toEqual([
      "tried to use macOS service com.apple.securityd: not allowed",
      "tried to use the network: not allowed here",
    ]);
    expect(r.offer).toEqual([
      {
        op: "write",
        target: "/Users/me/.codex/config.toml",
        risky: "changes Codex's settings, which run every time",
      },
    ]);
  });

  it("never offers ion's folders, nor starting apps or Apple Events", () => {
    const r = itemsOf(
      [
        d("file-read-data", "/Users/me/.local/share/ion/daemon.json"),
        d("file-write-create", "/Users/me/.config/ion/config.toml"),
        d("file-write-unlink", "/Users/me/.config"),
        d("mach-lookup", "com.apple.lsd.mapdb"),
        d("appleevent-send", ""),
      ],
      where,
    );
    expect(r.offer).toEqual([]);
    expect(r.refused.map((x) => x.text)).toEqual([
      "tried to reach ion's files: not allowed",
      "tried to start an app outside the sandbox: not allowed",
    ]);
  });

  // Live sandbox evals, 2026-11-29: opencode refreshing its models list in its read-only cache, and (Grok live sandbox
  // eval, 2026-11-29) every Grok chat start writing ~/.grok/installed-plugins/registry.lock, asked in nearly every chat.
  // Both agents run fine without: that agent's own housekeeping, exact names only, is refused quietly, never asked;
  // any other write to an agent's settings, or the same write from anything else, is still asked.
  describe("an agent's own housekeeping", () => {
    const cache = "/Users/me/.cache/opencode";
    const grok = "/Users/me/.grok";
    const w = {
      ...where,
      noWrite: [...where.noWrite, cache, grok],
      quiet: [
        {
          agent: "opencode",
          dir: cache,
          name: /^models\.json(\.\d+\.\d+\.tmp)?$/,
          text: "tried to refresh opencode's models list: not allowed",
        },
        {
          agent: "grok-build",
          dir: `${grok}/installed-plugins`,
          name: /^registry\.lock$/,
          text: "tried to lock Grok's plugin list: not allowed",
        },
      ],
    };
    it("is refused quietly for that agent: exact names only", () => {
      const r = itemsOf(
        [
          d("file-write-create", `${cache}/models.json.75626.1795961682602.tmp`),
          d("file-write-create", `${cache}/node_modules/x/index.js`),
          d("file-write-create", `${cache}/sub/models.json`),
        ],
        w,
        "opencode",
      );
      expect(r.refused.map((x) => x.text)).toEqual(["tried to refresh opencode's models list: not allowed"]);
      expect(r.offer.map((i) => i.target)).toEqual([
        `${cache}/node_modules/x/index.js`,
        `${cache}/sub/models.json`,
      ]);
      expect(r.offer.every((i) => i.risky)).toBe(true);
      const g = itemsOf([d("file-write-create", `${grok}/installed-plugins/registry.lock`)], w, "grok-build");
      expect(g.offer).toEqual([]);
      expect(g.refused.map((x) => x.text)).toEqual(["tried to lock Grok's plugin list: not allowed"]);
    });
    // Grok live sandbox eval (third run), 2026-11-29: a Claude Code plugin's hook that Grok runs starts claude.exe,
    // which saves ~/.claude.json; quiet only for Claude Code's own program, still asked for anything else.
    it("can be tied to the program that writes it", () => {
      const cj = {
        agent: "grok-build",
        dir: "/Users/me",
        name: /^\.claude\.json$/,
        text: "Claude Code, started by a plugin's hook, tried to save its state: not allowed",
        process: /^claude(\.exe)?$/,
      };
      const v = { ...where, noWrite: [...where.noWrite, "/Users/me/.claude.json"], quiet: [cj] };
      const by = (process: string) => [
        { tag: "t", process, op: "file-write-data", target: "/Users/me/.claude.json" },
      ];
      expect(itemsOf(by("claude.exe"), v, "grok-build").offer).toEqual([]);
      expect(itemsOf(by("grok"), v, "grok-build").offer[0]?.risky).toBeTruthy();
    });

    it("is still asked from another agent, a hook or a server", () => {
      const lock = [d("file-write-create", `${grok}/installed-plugins/registry.lock`)];
      expect(itemsOf(lock, w, "opencode").offer[0]?.risky).toBeTruthy();
      expect(itemsOf(lock, w).offer[0]?.risky).toBeTruthy();
    });
  });

  // The user, 2026-11-29: expected refusals in ion's folders (git listing other chats' worktrees, ion's opencode
  // config, Grok's temp files) logged "tried to reach ion's files" in every chat. Refused and said nowhere, scoped by
  // program, agent and run (commit security review, 2026-11-29); a real refusal (ion's daemon.json) is still said.
  it("drops ion's folders' expected refusals entirely, by program, agent and run; still says the others", () => {
    const silent = [
      {
        op: "read" as const,
        path: /^\/Users\/me\/\.local\/share\/ion\/worktrees\/[^/]+\/\.git$/,
        process: /^git$/,
      },
      {
        op: "write" as const,
        path: /^\/Users\/me\/\.local\/share\/ion\/homes\/(?<run>[\w-]+)\/x$/,
        agent: "grok-build",
      },
    ];
    const w = { ...where, silent };
    const by = (process: string, op: string, target: string) => [{ tag: "t", process, op, target }];
    const git = by("git", "file-read-metadata", "/Users/me/.local/share/ion/worktrees/c2/.git");
    expect(itemsOf(git, w, "opencode")).toEqual({ offer: [], refused: [] });
    expect(
      itemsOf(
        by("opencode", "file-read-metadata", "/Users/me/.local/share/ion/worktrees/c2/.git"),
        w,
        "opencode",
      ).refused,
    ).toHaveLength(1);
    const x = by("grok", "file-write-data", "/Users/me/.local/share/ion/homes/run_1/x");
    expect(itemsOf(x, w, "grok-build", "run_1").refused).toEqual([]);
    expect(itemsOf(x, w, "grok-build", "run_2").refused).toHaveLength(1);
    expect(itemsOf(x, w, "opencode", "run_1").refused).toHaveLength(1);
    const real = itemsOf(
      by("git", "file-read-data", "/Users/me/.local/share/ion/daemon.json"),
      w,
      "opencode",
    );
    expect(real.refused.map((r) => r.text)).toEqual(["tried to reach ion's files: not allowed"]);
  });

  it("says when a write is to an agent's settings: the agent's own for its run, another's otherwise", () => {
    const writes = [d("file-write-create", "/Users/me/.claude/settings.json")];
    expect(itemsOf(writes, where).offer[0]?.risky).toBe(
      "changes Claude Code's settings, which run every time",
    );
    expect(itemsText(itemsOf(writes, where).offer, where)).toBe(
      "write to an agent's settings (~/.claude/settings.json)",
    );
    const own = { ...where, own: ["/Users/me/.claude"] };
    expect(itemsText(itemsOf(writes, own).offer, own)).toBe(
      "write to the agent's own settings (~/.claude/settings.json)",
    );
  });

  it("keeps at most 50 items, and says how many more", () => {
    const many = Array.from({ length: 60 }, (_, i) => d("file-write-create", `/w/${i}`));
    const r = itemsOf(many, where);
    expect(r.offer).toHaveLength(50);
    expect(itemsText(r.offer.slice(0, 8), where, 6)).toMatch(/, and 2 more$/);
  });

  it("leaves out what ion's sandbox never denies (other operations)", () => {
    expect(itemsOf([d("sysctl-read", "kern.x"), d("iokit-open", "X")], where)).toEqual({
      offer: [],
      refused: [],
    });
  });
});
