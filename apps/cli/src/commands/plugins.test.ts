import { describe, expect, it } from "vitest";
import { catalogLines, pluginLines } from "./plugins.js";

// Plan 24 Task 1: `ion plugins` shows each part, where it runs, what it uses and why it's off.
/** A full SHA: the catalog prints it whole, as `ion plugins add` takes only that (automated scan #3). */
const FULL = `abcdef0123${"4".repeat(30)}`;

describe("ion plugins", () => {
  it("lists a plugin's parts with where each runs", () => {
    const text = pluginLines({
      name: "kit",
      source: "https://x.dev/r.git",
      path: "plugins/kit",
      commit: "0fbfda5aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      hash: "h",
      notes: ["kit: x left out (a link)"],
      parts: [
        {
          id: "skill:rules",
          kind: "skill",
          runsIn: ["claude-code", "codex", "grok-build", "opencode"],
          on: true,
          uses: [],
          hash: "h",
          // Its size in a prompt (Plan 24 Task 6).
          tokens: { "claude-code": 12, codex: 12 },
          stale: true,
        },
        {
          id: "hook:PreToolUse",
          kind: "hook",
          runsIn: "ion",
          on: false,
          uses: ["python"],
          hash: "h",
        },
        {
          id: "command:kit",
          kind: "command",
          runsIn: ["claude-code", "grok-build"],
          on: false,
          uses: [],
          hash: "h",
        },
        {
          id: "other:lspServers",
          kind: "other",
          runsIn: [],
          on: false,
          uses: [],
          hash: "h",
          why: "ion doesn't read lspServers",
        },
      ],
    });
    expect(text.split("\n")).toEqual([
      "kit  0fbfda5  https://x.dev/r.git plugins/kit",
      "  skill:rules       on   every agent                      12 tokens  not used lately",
      "  hook:PreToolUse   off  ion                      python",
      "  command:kit       off  Claude Code, Grok Build",
      "  other:lspServers  off  nowhere                                     ion doesn't read lspServers",
      "  kit: x left out (a link)",
    ]);
  });

  it("lists a marketplace with where each plugin comes from", () => {
    const c = {
      name: "shop",
      commit: FULL,
      plugins: [
        {
          name: "kit",
          source: "/r",
          commit: FULL,
          path: "plugins/kit",
        },
      ],
    };
    expect(catalogLines(c)).toBe(`shop at abcdef0\nkit  /r@${FULL}  --path plugins/kit`);
  });

  // Task 1 review, 2026-11-28 (Minor 9): a plugin from a folder says it isn't pinned.
  it("says a local plugin isn't pinned", () => {
    const p = { name: "kit", source: "/r", local: true as const, commit: FULL, hash: "h", parts: [] };
    expect(pluginLines(p).split("\n")[0]).toBe("kit  abcdef0  /r  local, not pinned");
  });

  it("says which marketplace entries were left out", () => {
    const c = {
      name: "shop",
      commit: FULL,
      plugins: [],
      notes: ["short left out: its pin abc1234 isn't a commit's full SHA"],
    };
    expect(catalogLines(c)).toBe(
      "shop: no plugins\n  short left out: its pin abc1234 isn't a commit's full SHA",
    );
  });
});
