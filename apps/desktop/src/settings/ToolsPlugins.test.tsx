// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import type { HarnessInfo, InstalledPlugin, PluginPart, SavedCatalog, ToolsInfo } from "@ion/schema";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SettingsData } from "./data.js";
import { Tools } from "./Tools.js";

// Plan 24 Task 6: Settings → Tools → Plugins, built as the design lab draws it (the user, 2026-11-28): installed plugins
// part by part (where each runs, what it uses, its size), Discover with search and a category filter, install asking
// part by part, Review of a changed part, updates, the refuse-if-it-fails switch, and "Use in all agents".

vi.mock("../opener.js", () => ({
  CANT_OPEN: "Couldn't open it",
  openFile: vi.fn(),
  openLink: vi.fn(async () => {}),
}));
afterEach(cleanup);

const agent = (id: string, label: string): HarnessInfo => ({
  id,
  label,
  installed: true,
  signedIn: true,
  models: [],
  defaultModel: null,
});
const AGENTS = [
  agent("claude-code", "Claude Code"),
  agent("codex", "Codex"),
  agent("grok-build", "Grok Build"),
  agent("opencode", "opencode"),
];
const EVERY = ["claude-code", "codex", "grok-build", "opencode"];
const data: SettingsData = { harnesses: AGENTS, settings: null, ions: [], projects: [], reload: () => {} };

const part = (id: string, o: Partial<PluginPart> = {}): PluginPart => ({
  id,
  kind: id.split(":")[0] as PluginPart["kind"],
  runsIn: EVERY,
  on: false,
  uses: [],
  hash: `h-${id}`,
  ...o,
});

const hookify = (o: Partial<InstalledPlugin> = {}): InstalledPlugin => ({
  name: "hookify",
  source: "https://github.com/anthropics/claude-plugins-official.git",
  path: "plugins/hookify",
  commit: "0fbfda5".padEnd(40, "0"),
  hash: "x",
  parts: [
    part("hook:PreToolUse", {
      runsIn: "ion",
      uses: ["python"],
      event: "PreToolUse",
      matcher: "Bash|Edit",
      on: true,
    }),
    part("hook:Stop", { runsIn: "ion", uses: ["python"], event: "Stop", conversation: true }),
    part("skill:writing-rules", { on: true, tokens: { "claude-code": 1800, codex: 1800 }, stale: true }),
    part("command:hookify", { runsIn: ["claude-code", "grok-build"], tokens: { "claude-code": 60 } }),
    part("command:hookify:list", { runsIn: ["claude-code", "grok-build"] }),
    part("mcp:docs", {
      runsIn: "ion",
      uses: ["network"],
      line: "mcp.example.com",
      keys: ["DOCS_KEY", "DOCS_HOST"],
      connection: "plugin:hookify:docs",
      needs: "key",
      missing: ["DOCS_KEY"],
    }),
  ],
  ...o,
});

const info = (plugins: ToolsInfo["own"]["plugins"] = []): ToolsInfo => ({
  mcpFile: "/home/you/.ion/mcp.json",
  mcp: [],
  leftOut: [],
  hooks: [
    { event: "tool.before", name: "Before a tool runs", builtIn: { name: "Auto-approval" }, hooks: [] },
    { event: "turn.ended", name: "A turn ends", hooks: [] },
  ],
  skills: [],
  support: {},
  own: { agents: {}, servers: [], plugins },
});

const shelf: SavedCatalog = {
  name: "claude-plugins-official",
  source: "https://github.com/anthropics/claude-plugins-official.git",
  commit: "0fbfda5".padEnd(40, "0"),
  plugins: [
    { name: "hookify", source: "x", category: "security", description: "Rules for risky commands" },
    {
      name: "commit-guard",
      source: "https://github.com/anthropics/claude-plugins-official.git",
      path: "plugins/commit-guard",
      category: "development",
      description: "Checks tests before a commit",
      counts: { skill: 1, hook: 1 },
    },
  ],
  notes: ["lint-everything left out: its pin abc isn't a commit's full SHA"],
};

/** A daemon with plugins: `plugins.list` answers `now`; each change is recorded. */
function daemon(
  o: {
    list?: InstalledPlugin[];
    own?: ToolsInfo["own"]["plugins"];
    answer?: (cmd: string, a: never) => unknown;
  } = {},
) {
  let list = o.list ?? [hookify()];
  const call = vi.fn(async (cmd: string, a?: unknown) => {
    const given = o.answer?.(cmd, a as never);
    if (given !== undefined) return given;
    if (cmd === "tools.list") return info(o.own);
    if (cmd === "tools.importable") return { servers: [], prompts: [], problems: [], skipped: [] };
    if (cmd === "plugins.list") return list;
    if (cmd === "plugins.catalogs")
      return {
        added: [shelf],
        suggested: [
          {
            name: "superpowers-marketplace",
            source: "https://github.com/obra/superpowers-marketplace.git",
            description: "Skills",
          },
        ],
      };
    return [];
  });
  const client = { call, subscribe: vi.fn(async () => () => {}) } as unknown as IonClient;
  return { client, call, set: (l: InstalledPlugin[]) => (list = l) };
}

const show = async (d: ReturnType<typeof daemon>, tab = "Plugins") => {
  render(<Tools client={d.client} data={data} />);
  fireEvent.click(await screen.findByRole("button", { name: tab }));
};
const row = (name: string) => screen.getByText(name, { selector: ".tname" }).closest(".trow") as HTMLElement;
const findRow = async (name: string) =>
  (await screen.findByText(name, { selector: ".tname" })).closest(".trow") as HTMLElement;

describe("Settings → Tools → Plugins: installed", () => {
  it("a part's row says where it runs and what it uses", async () => {
    await show(daemon());
    fireEvent.click(await findRow("hookify"));
    const pre = row("Before a tool runs");
    // The user, 2026-11-30: Settings → Tools shows no commands or paths; a row is its name, icon, agents and state marks.
    expect(pre.textContent).not.toContain("Bash|Edit");
    expect(within(pre).getByText("runs Python")).toBeTruthy();
    expect(within(pre).getByText("ion, before each tool call")).toBeTruthy();
    // The user, 2026-11-29: hookify's rules on the conversation fire on Claude Code only, its Bash and file rules
    // everywhere: a muted note, not a warning; the warning stays for a part that truly can't run on an agent.
    const note = within(row("A turn ends")).getByText("Rules on the conversation: Claude Code only");
    expect(note.className).not.toContain("warn");
    expect(within(row("A turn ends")).queryByText(/Can't fully run/)).toBeNull();
    expect(within(row("writing-rules")).getByText("Every agent")).toBeTruthy();
    // Quiet settings (the user, 2026-11-29): what it needs is a mark by its name, the key's name on hover.
    expect(within(row("docs")).getByRole("img", { name: "Needs a key: DOCS_KEY" })).toBeTruthy();
    // Security review, 2026-11-29: every ${NAME} it uses is on its row once, given or not (tour: not twice).
    expect(within(row("docs")).getByTitle("Keys it uses").textContent).toBe("DOCS_HOST");
    expect(within(row("docs")).queryAllByText(/DOCS_KEY/)).toHaveLength(0);
    expect(within(row("docs")).getByText("network")).toBeTruthy();
    // The plugin's row: its source, pinned commit, and how many parts are on.
    expect(within(row("hookify")).getByText("0fbfda5")).toBeTruthy();
    expect(within(row("hookify")).getByText("2 of 5 on")).toBeTruthy();
  });

  // The user, 2026-11-30: Settings → Tools shows no paths; a plugin from a folder on this computer shows its folder on
  // its name's hover only (one from GitHub keeps its short owner/repo).
  it("a plugin from a folder shows no path on its row", async () => {
    await show(daemon({ list: [hookify({ source: "/opt/made-up/hookify", local: true })] }));
    const r = await findRow("hookify");
    expect(r.textContent).not.toContain("/opt/made-up");
    expect(within(r).getByText("hookify", { selector: ".tname" }).getAttribute("title")).toBe(
      "/opt/made-up/hookify",
    );
  });

  // Plan 24 Task 6 builder found plugin MCP parts never reached runs, 2026-11-29: a plugin's server gets the same key
  // and sign-in your own connections have, on its row (the lab's Add key / Sign in, "Needs sign-in").
  it("a plugin's server: Add key keeps it under the server's id; Sign in signs in to it", async () => {
    const d = daemon({
      list: [
        hookify({
          parts: [
            part("mcp:docs", {
              runsIn: "ion",
              connection: "plugin:hookify:docs",
              needs: "key",
              missing: ["DOCS_KEY"],
            }),
            part("mcp:hosted", {
              runsIn: "ion",
              connection: "plugin:hookify:hosted",
              needs: "sign in",
              on: true,
            }),
          ],
        }),
      ],
      answer: (cmd) => (cmd === "tools.signIn" ? { url: "https://auth.example.com/x" } : undefined),
    });
    await show(d);
    expect(within(await findRow("hookify")).getByRole("img", { name: "Needs a key" })).toBeTruthy();
    fireEvent.click(row("hookify"));
    fireEvent.click(within(row("docs")).getByRole("button", { name: "Add key" }));
    const box = screen.getByLabelText("DOCS_KEY");
    fireEvent.change(box, { target: { value: "k-123" } });
    const lists = d.call.mock.calls.filter(([c]) => c === "plugins.list").length;
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("tools.setKey", {
        id: "plugin:hookify:docs",
        name: "DOCS_KEY",
        key: "k-123",
      }),
    );
    await waitFor(() =>
      expect(d.call.mock.calls.filter(([c]) => c === "plugins.list")).toHaveLength(lists + 1),
    );
    expect(within(row("hosted")).getByRole("img", { name: "Needs sign-in" })).toBeTruthy();
    fireEvent.click(within(row("hosted")).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(d.call).toHaveBeenCalledWith("tools.signIn", { id: "plugin:hookify:hosted" }));
  });

  it("a plugin's commands are one row with one switch", async () => {
    const d = daemon();
    await show(d);
    fireEvent.click(await findRow("hookify"));
    const cmds = row("/hookify");
    expect(within(cmds).getByText("and /hookify:list")).toBeTruthy();
    expect(within(cmds).getByText("Claude Code, Grok Build")).toBeTruthy();
    fireEvent.click(within(cmds).getByRole("switch", { name: "/hookify" }));
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("plugins.setPart", {
        name: "hookify",
        part: "command:hookify:list",
        on: true,
      }),
    );
    expect(d.call).toHaveBeenCalledWith("plugins.setPart", {
      name: "hookify",
      part: "command:hookify",
      on: true,
    });
  });

  it("sizes show per agent; nothing is turned off", async () => {
    const d = daemon();
    await show(d);
    fireEvent.click(await findRow("hookify"));
    const size = within(row("writing-rules")).getByText("1.8k tokens");
    expect(size.getAttribute("title")).toBe("Claude Code 1.8k · Codex 1.8k");
    expect(within(row("writing-rules")).getByRole("img", { name: "Not used lately" })).toBeTruthy();
    expect(
      within(row("writing-rules"))
        .getByRole("switch", { name: "writing-rules" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(d.call.mock.calls.filter(([c]) => c === "plugins.setPart")).toEqual([]);
  });

  it("a hook ion runs has Refuse if it fails, yours to set", async () => {
    const d = daemon();
    await show(d);
    fireEvent.click(await findRow("hookify"));
    fireEvent.click(within(row("Before a tool runs")).getByRole("switch", { name: "Refuse if it fails" }));
    expect(d.call).toHaveBeenCalledWith("plugins.setFailClosed", {
      name: "hookify",
      part: "hook:PreToolUse",
      on: true,
    });
    expect(within(row("writing-rules")).queryByRole("switch", { name: "Refuse if it fails" })).toBeNull();
    // Tour, 2026-11-29: a turn's end can't refuse anything, so it has no such switch.
    expect(within(row("A turn ends")).queryByRole("switch", { name: "Refuse if it fails" })).toBeNull();
  });

  // The user, 2026-11-29: a plugin's part you let out of ion's sandbox (Always) says so; a click keeps it in again.
  it("a part let out of the sandbox shows it, and a click keeps it in", async () => {
    const out = hookify();
    out.parts = out.parts.map((x) => {
      if (x.id === "hook:PreToolUse") return { ...x, outside: "write" as const };
      return x.id === "mcp:docs" ? { ...x, outside: "loose" as const } : x;
    });
    const d = daemon({
      list: [out],
      answer: (cmd) => (cmd === "tools.keepInSandbox" ? { ok: true } : undefined),
    });
    await show(d);
    fireEvent.click(await findRow("hookify"));
    expect(within(row("writing-rules")).queryByRole("button", { name: /in the sandbox/ })).toBeNull();
    expect(
      within(row("docs")).getByRole("button", { name: "Keep docs in the sandbox" }).getAttribute("title"),
    ).toBe("Looser sandbox: click to put it back");
    fireEvent.click(
      within(row("Before a tool runs")).getByRole("button", {
        name: "Keep Before a tool runs in the sandbox",
      }),
    );
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("tools.keepInSandbox", { key: "plugin:hookify:hook:PreToolUse" }),
    );
  });

  it("Changed: Review shows the diff and new uses, then turns it on as it is now", async () => {
    const changed = hookify({
      parts: [
        part("skill:writing-rules", { changed: true, why: "its files changed since you turned it on" }),
      ],
    });
    const d = daemon({
      list: [changed],
      answer: (cmd) =>
        cmd === "plugins.review"
          ? {
              hash: "h-now",
              files: [{ path: "skills/writing-rules/x.py", diff: "+import os" }],
              newUses: ["python"],
            }
          : undefined,
    });
    await show(d);
    const p = await findRow("hookify");
    expect(within(p).getByRole("img", { name: /^Changed/ })).toBeTruthy();
    fireEvent.click(p);
    expect(within(row("writing-rules")).getByRole("switch", { name: "writing-rules" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(within(row("writing-rules")).getByRole("button", { name: "Review" }));
    expect(await screen.findByText("skills/writing-rules/x.py")).toBeTruthy();
    expect(screen.getByText("+import os")).toBeTruthy();
    expect(screen.getByText("New: runs Python")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn on as it is now" }));
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("plugins.setPart", {
        name: "hookify",
        part: "skill:writing-rules",
        on: true,
        hash: "h-now",
      }),
    );
  });

  // Plan 24 Task 6 review, 2026-11-29: when ion can't fetch the commit again there's nothing to compare; the review
  // says so as a problem, and turning it on is an explicit "Turn on anyway", never the usual button.
  it("a review with nothing to compare says so, and only Turn on anyway turns it on", async () => {
    const d = daemon({
      list: [hookify({ parts: [part("skill:writing-rules", { changed: true })] })],
      answer: (cmd) =>
        cmd === "plugins.review"
          ? {
              hash: "h-now",
              files: [],
              newUses: [],
              note: "ion couldn't fetch 0fbfda5 again to compare",
              unseen: true,
            }
          : undefined,
    });
    await show(d);
    fireEvent.click(await findRow("hookify"));
    fireEvent.click(within(row("writing-rules")).getByRole("button", { name: "Review" }));
    const note = await screen.findByText("ion couldn't fetch 0fbfda5 again to compare");
    expect(note.className).toBe("perr");
    expect(screen.queryByRole("button", { name: "Turn on as it is now" })).toBeNull();
    const anyway = screen.getByRole("button", { name: "Turn on anyway" });
    expect(anyway.className).toBe("btn");
    fireEvent.click(anyway);
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("plugins.setPart", {
        name: "hookify",
        part: "skill:writing-rules",
        on: true,
        hash: "h-now",
      }),
    );
  });

  it("Update available shows what changes per part; Update moves it", async () => {
    const d = daemon({
      list: [
        hookify({
          update: {
            commit: "4e2a9c1".padEnd(40, "0"),
            checkedAt: "2026-11-29T02:00:00Z",
            parts: [
              { id: "skill:browser-testing", kind: "skill", change: "new", runsIn: EVERY },
              { id: "mcp:docs", kind: "mcp", change: "changed", runsIn: "ion", newUses: ["network"] },
              { id: "command:hookify", kind: "command", change: "removed", runsIn: ["claude-code"] },
            ],
          },
        }),
      ],
    });
    await show(d);
    const p = await findRow("hookify");
    expect(within(p).getByRole("img", { name: "Update available" })).toBeTruthy();
    fireEvent.click(within(p).getByRole("button", { name: "Update" }));
    expect(within(row("browser-testing")).getByText("New")).toBeTruthy();
    expect(within(row("docs")).getByText("New: network")).toBeTruthy();
    expect(within(row("/hookify")).getByText("Removed")).toBeTruthy();
    expect(screen.getByText("0fbfda5 → 4e2a9c1")).toBeTruthy();
    // Tour, 2026-11-29: the row's own Update goes while its changes show (the bar has one).
    expect(within(row("hookify")).queryByRole("button", { name: "Update" })).toBeNull();
    expect(d.call.mock.calls.some(([c]) => c === "plugins.update")).toBe(false);
    const bar = screen.getByText("0fbfda5 → 4e2a9c1").closest(".srow") as HTMLElement;
    fireEvent.click(within(bar).getByRole("button", { name: "Update" }));
    await waitFor(() => expect(d.call).toHaveBeenCalledWith("plugins.update", { name: "hookify" }));
  });

  it("Use in all agents adds ion's copy and leaves the agent's own", async () => {
    const own = [
      {
        agent: "claude-code",
        name: "superpowers",
        version: "5",
        bundles: { skills: 14, servers: 0, commands: 0, agents: 0 },
      },
      {
        agent: "claude-code",
        name: "hookify",
        version: "1",
        bundles: { skills: 1, servers: 0, commands: 4, agents: 1 },
      },
      // Tour, 2026-11-29: ion can tell where only Claude Code's came from; another agent's offers nothing.
      {
        agent: "codex",
        name: "sales",
        version: "1",
        bundles: { skills: 1, servers: 0, commands: 0, agents: 0 },
      },
    ];
    const d = daemon({
      own,
      answer: (cmd) => (cmd === "plugins.useInAll" ? hookify({ name: "superpowers" }) : undefined),
    });
    await show(d);
    await screen.findByText("In your agents");
    // One also in ion says so, with no button, not dimmed: ion's copy is what runs (the user, 2026-11-29: an agent's
    // own plugins never load in ion's chats, so the rest are dimmed).
    const both = screen
      .getAllByText("hookify", { selector: ".tname" })
      .map((e) => e.closest(".trow") as HTMLElement);
    expect(within(both.at(-1)!).getByText("Also in ion")).toBeTruthy();
    expect(both.at(-1)!.className).not.toContain("dim");
    expect(row("superpowers").className).toContain("dim");
    expect(within(row("sales")).queryByRole("button")).toBeNull();
    fireEvent.click(within(row("superpowers")).getByRole("button", { name: "Use in all agents" }));
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("plugins.useInAll", { agent: "claude-code", name: "superpowers" }),
    );
    // Nothing of the agent's own is turned off or removed.
    expect(d.call.mock.calls.filter(([c]) => /remove|setOn|setPart/.test(c))).toEqual([]);
  });
});

describe("Settings → Tools → Plugins: Discover", () => {
  const discover = async (d: ReturnType<typeof daemon>) => {
    await show(d);
    fireEvent.click(await screen.findByRole("button", { name: "Discover" }));
    fireEvent.click(await screen.findByRole("button", { name: /claude-plugins-official/ }));
    await screen.findByText("commit-guard", { selector: ".tname" });
  };

  // The user, 2026-11-29: a catalog starts closed, so Discover stays short with many catalogs added.
  it("a catalog starts closed with its count, and opens on click", async () => {
    await show(daemon());
    fireEvent.click(await screen.findByRole("button", { name: "Discover" }));
    const head = await screen.findByRole("button", { name: /claude-plugins-official/ });
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(within(head).getByText("2 plugins")).toBeTruthy();
    expect(screen.queryByText("commit-guard", { selector: ".tname" })).toBeNull();
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("commit-guard", { selector: ".tname" })).toBeTruthy();
    fireEvent.click(head);
    expect(screen.queryByText("commit-guard", { selector: ".tname" })).toBeNull();
  });

  it("a search opens the catalogs it finds plugins in, with how many", async () => {
    await show(daemon());
    fireEvent.click(await screen.findByRole("button", { name: "Discover" }));
    const head = await screen.findByRole("button", { name: /claude-plugins-official/ });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search plugins" }), {
      target: { value: "tests" },
    });
    expect(screen.getByText("commit-guard", { selector: ".tname" })).toBeTruthy();
    expect(within(head).getByText("1 of 2")).toBeTruthy();
    fireEvent.click(head);
    expect(screen.queryByText("commit-guard", { selector: ".tname" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search plugins" }), { target: { value: "zzz" } });
    expect(within(head).getByText("0 of 2")).toBeTruthy();
    expect(head.getAttribute("aria-expanded")).toBe("false");
  });

  it("searches and filters by category; installed ones say so; left out ones say why", async () => {
    await discover(daemon());
    expect(within(row("hookify")).getByText("Installed")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Left out: its pin abc isn't a commit's full SHA" })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "security" } });
    expect(screen.queryByText("commit-guard", { selector: ".tname" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "" } });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search plugins" }), {
      target: { value: "tests" },
    });
    expect(screen.getByText("commit-guard", { selector: ".tname" })).toBeTruthy();
    expect(screen.queryByText("hookify", { selector: ".tname" })).toBeNull();
  });

  it("a suggested catalog is added only on click", async () => {
    const d = daemon();
    await discover(d);
    expect(d.call.mock.calls.some(([c]) => c === "plugins.addCatalog")).toBe(false);
    fireEvent.click(within(row("superpowers-marketplace")).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("plugins.addCatalog", {
        source: "https://github.com/obra/superpowers-marketplace.git",
      }),
    );
  });

  it("installing asks per part, all off", async () => {
    const fresh = hookify({
      name: "commit-guard",
      parts: [part("skill:commit-rules"), part("hook:PreToolUse", { runsIn: "ion", event: "PreToolUse" })],
    });
    const d = daemon({ answer: (cmd) => (cmd === "plugins.add" ? fresh : undefined) });
    await discover(d);
    fireEvent.click(within(row("commit-guard")).getByRole("button", { name: "Install" }));
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("plugins.add", {
        source: "https://github.com/anthropics/claude-plugins-official.git",
        path: "plugins/commit-guard",
      }),
    );
    const rules = await findRow("commit-rules");
    const sw = within(rules).getByRole("switch", { name: "commit-rules" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(
      within(row("Before a tool runs"))
        .getByRole("switch", { name: "Before a tool runs" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    expect(screen.getByText("0 of 2 on")).toBeTruthy();
    fireEvent.click(sw);
    expect(screen.getByText("1 of 2 on")).toBeTruthy();
    // Nothing is turned on until you click Install.
    expect(d.call.mock.calls.some(([c]) => c === "plugins.setPart")).toBe(false);
    const bar = screen.getByText("1 of 2 on").closest(".srow") as HTMLElement;
    await act(async () => fireEvent.click(within(bar).getByRole("button", { name: "Install" })));
    expect(d.call).toHaveBeenCalledWith("plugins.setPart", {
      name: "commit-guard",
      part: "skill:commit-rules",
      on: true,
      confirm: true,
    });
    expect(d.call.mock.calls.filter(([c]) => c === "plugins.setPart")).toHaveLength(1);
  });

  // Plan 24 Task 7 live check, 2026-11-29: fetching a plugin from GitHub took up to 10 s, and Install sat there
  // unchanged, with no sign anything was happening; a second click fetched it again.
  it("Install shows it's fetching until the parts are there", async () => {
    let fetched: (k: InstalledPlugin) => void = () => {};
    const fresh = hookify({ name: "commit-guard", parts: [part("skill:commit-rules")] });
    const d = daemon({
      answer: (cmd) => (cmd === "plugins.add" ? new Promise((r) => (fetched = r)) : undefined),
    });
    await discover(d);
    fireEvent.click(within(row("commit-guard")).getByRole("button", { name: "Install" }));
    expect(within(row("commit-guard")).queryByRole("button", { name: "Install" })).toBeNull();
    expect(within(row("commit-guard")).getByRole("status", { name: "Fetching" })).toBeTruthy();
    await act(async () => fetched(fresh));
    expect(await findRow("commit-rules")).toBeTruthy();
    expect(within(row("commit-guard")).queryByRole("status")).toBeNull();
  });

  it("Add on a suggested catalog and Add from URL show they're fetching", async () => {
    let read: (x: unknown) => void = () => {};
    const slow = (cmd: string) => cmd === "plugins.addCatalog" || cmd === "plugins.add";
    const d = daemon({ answer: (cmd) => (slow(cmd) ? new Promise((r) => (read = r)) : undefined) });
    await discover(d);
    fireEvent.click(within(row("superpowers-marketplace")).getByRole("button", { name: "Add" }));
    expect(within(row("superpowers-marketplace")).getByRole("status", { name: "Fetching" })).toBeTruthy();
    await act(async () => read({}));
    expect(within(row("superpowers-marketplace")).queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add catalog" }));
    const url = screen.getByRole("textbox", { name: "URL" });
    const bar = url.closest(".srow") as HTMLElement;
    fireEvent.change(url, { target: { value: "/srv/cat" } });
    fireEvent.click(within(bar).getByRole("button", { name: "Add" }));
    expect(within(bar).getByRole("status", { name: "Fetching" })).toBeTruthy();
    expect(within(bar).queryByRole("button", { name: "Add" })).toBeNull();
  });
});

describe("Settings → Tools → Hooks with plugins", () => {
  it("every event has Add; a plugin's hook sits under its event with its switch", async () => {
    await show(daemon(), "Hooks");
    expect(screen.getByRole("button", { name: "Add to A turn ends" })).toBeTruthy();
    const plugRows = screen
      .getAllByText("hookify", { selector: ".tname" })
      .map((e) => e.closest(".trow") as HTMLElement);
    expect(plugRows).toHaveLength(2);
    expect(within(plugRows[0]!).getByRole("switch", { name: "hookify" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    // Plan 24 Task 7 live check, 2026-11-29: the Plugins tab said hookify's turn-end hook can't fully run outside
    // Claude Code; its row under Hooks didn't (the lab's plugHooks does).
    expect(within(plugRows[1]!).getByText("Rules on the conversation: Claude Code only")).toBeTruthy();
  });
});

// Plan 22 Task 5, folded into Plan 24 Task 6: each agent's own tools show their size in the prompt; none is turned off.
describe("Settings → Tools → Skills: sizes", () => {
  // The user, 2026-11-30: Settings → Tools shows no commands or paths; a row is its name, icon, agents and state marks.
  it("an agent's own skill shows no size or description line, its description on hover", async () => {
    const skill = {
      id: "~/.codex/skills/a11y",
      name: "a11y",
      description: "Checks changed screens for contrast and focus order",
      whose: "codex" as const,
      where: "~/.codex/skills/a11y",
      on: false,
      support: { codex: "own" as const },
      hash: "b",
      own: "codex",
    };
    const d = daemon({
      answer: (cmd) => (cmd === "tools.list" ? { ...info(), skills: [skill] } : undefined),
    });
    await show(d, "Skills");
    const r = await findRow("a11y");
    expect(r.textContent).not.toContain("tokens");
    expect(r.textContent).not.toContain("~/.codex");
    expect(within(r).getByText("a11y", { selector: ".tname" }).getAttribute("title")).toBe(
      "Checks changed screens for contrast and focus order",
    );
    expect(within(row("a11y")).queryByRole("switch")).toBeNull();
  });
});

describe("a plugin's parts on the other tabs", () => {
  it("its server under Connections and its skill under Skills, each saying which plugin, with the same switch", async () => {
    const d = daemon();
    render(<Tools client={d.client} data={data} />);
    const docs = await findRow("docs");
    expect(within(docs).getByTitle("From a plugin").textContent).toBe("hookify");
    fireEvent.click(screen.getByRole("button", { name: "Skills" }));
    fireEvent.click(within(await findRow("writing-rules")).getByRole("switch", { name: "writing-rules" }));
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("plugins.setPart", {
        name: "hookify",
        part: "skill:writing-rules",
        on: false,
      }),
    );
  });
});

describe("a catalog on this computer", () => {
  // Tour, 2026-11-29: installing from a catalog you added from a folder said "needs --local".
  it("installs its plugins as local, as you added it", async () => {
    const local: SavedCatalog = {
      ...shelf,
      source: "/home/you/cat",
      plugins: [{ name: "kit", source: "/home/you/cat", path: "plugins/kit" }],
      notes: [],
    };
    const d = daemon({
      answer: (cmd) => (cmd === "plugins.catalogs" ? { added: [local], suggested: [] } : undefined),
    });
    await show(d);
    fireEvent.click(await screen.findByRole("button", { name: "Discover" }));
    fireEvent.click(await screen.findByRole("button", { name: /claude-plugins-official/ }));
    fireEvent.click(within(await findRow("kit")).getByRole("button", { name: "Install" }));
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("plugins.add", {
        source: "/home/you/cat",
        path: "plugins/kit",
        local: true,
      }),
    );
  });
});
