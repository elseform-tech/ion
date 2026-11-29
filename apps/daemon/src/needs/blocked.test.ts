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
        risky: "lets it change Codex's settings, which run every time",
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

  // Live sandbox eval, 2026-11-29: opencode refreshing its models list in its read-only cache asked in every chat once
  // the list was stale; it runs fine without it, so it's refused, never asked.
  it("refuses opencode's models list refresh, never asks", () => {
    const cache = "/Users/me/.cache/opencode";
    const w = { ...where, noWrite: [...where.noWrite, cache] };
    const r = itemsOf(
      [
        d("file-write-create", `${cache}/models.json.75626.1795961682602.tmp`),
        d("file-write-create", `${cache}/models.json`),
        d("file-write-create", `${cache}/node_modules/x/index.js`),
      ],
      w,
    );
    expect(r.refused.map((x) => x.text)).toEqual(["tried to refresh opencode's models list: not allowed"]);
    expect(r.offer.map((i) => i.target)).toEqual([`${cache}/node_modules/x/index.js`]);
    expect(r.offer[0]?.risky).toBeTruthy();
  });

  it("says when a write is to an agent's settings: the agent's own for its run, another's otherwise", () => {
    const writes = [d("file-write-create", "/Users/me/.claude/settings.json")];
    expect(itemsOf(writes, where).offer[0]?.risky).toBe(
      "lets it change Claude Code's settings, which run every time",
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
