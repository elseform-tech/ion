// @vitest-environment jsdom
import { ApiCallError, type IonClient } from "@ion/client/browser";
import { EV, type HarnessInfo, HOOK_EVENTS, type ImportInfo, type ToolsInfo } from "@ion/schema";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openFile, openLink } from "../opener.js";
import { Uses } from "./plugins-part.js";
import { Settings } from "./Settings.js";
import { openPage, settings } from "./testing.js";

vi.mock("../opener.js", () => ({
  CANT_OPEN: "Couldn't open it",
  openFile: vi.fn(async () => "opened"),
  openLink: vi.fn(async () => {}),
}));

// Native UX review, Dec 16: the globe touched the network label in expanded apps.
it("separates permission icons from their labels", () => {
  const { container } = render(<Uses uses={["network"]} />);
  expect(container.querySelector("svg")?.style.marginInlineEnd).toBe("4px");
});

afterEach(() => {
  cleanup();
  vi.mocked(openFile).mockClear();
  vi.mocked(openLink).mockClear();
});

const NAMES = [
  "Before a tool runs",
  "A chat starts",
  "A chat finishes",
  "A chat fails",
  "Something needs you",
  "You answered",
  "A routine ran",
  "A chat is archived",
  "The briefing is posted",
  // A chat's own events (Plan 24 Task 6).
  "After a tool runs",
  "Before a message is sent",
  "A session starts",
  "A turn ends",
];
const EVENTS = HOOK_EVENTS.map((e, i) => [e, NAMES[i]!] as const);
const FINISHED = HOOK_EVENTS[2];

const agent = (id: string, label: string): HarnessInfo => ({
  id,
  label,
  installed: true,
  signedIn: true,
  models: [],
  defaultModel: null,
});

const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** Tools as the daemon reads them: one of each kind of server, a hook on A chat finishes, three skills. */
function info(o: Partial<ToolsInfo> = {}): ToolsInfo {
  return {
    mcpFile: "/home/you/.ion/mcp.json",
    mcp: [
      {
        id: "files",
        name: "files",
        on: true,
        auth: "none",
        transport: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
        env: [],
        keys: [],
        signedIn: false,
      },
      {
        id: "linear",
        name: "linear",
        on: false,
        new: true,
        auth: "oauth",
        transport: "http",
        url: "https://mcp.linear.app/mcp",
        headers: [],
        keys: [],
        signedIn: false,
        needs: "sign in",
      },
    ],
    leftOut: [],
    hooks: EVENTS.map(([event, name]) => ({
      event,
      name,
      ...(event === "tool.before" ? { builtIn: { name: "Auto-approval" as const } } : {}),
      hooks:
        event === FINISHED
          ? [{ id: "h1", name: "Log", on: true, event, run: "echo done >> /tmp/ion-tour-hooks.log" }]
          : [],
    })),
    skills: [
      {
        id: "~/.claude/skills/release",
        name: "release",
        description: "Release notes from merged pull requests",
        whose: "claude",
        where: "~/.claude/skills/release",
        on: false,
        new: true,
        support: { "claude-code": "ion" },
        hash: "aaaaaaaaaaaa",
      },
      {
        id: "~/.codex/skills/a11y",
        name: "a11y",
        description: "Checks changed screens",
        whose: "codex",
        where: "~/.codex/skills/a11y",
        on: false,
        support: { codex: "own" },
        hash: "bbbbbbbbbbbb",
        own: "codex",
      },
    ],
    support: {
      "claude-code": { http: true, stdio: true, skills: true },
      "grok-build": { http: true, stdio: true, skills: false },
    },
    own: {
      agents: { "claude-code": true, codex: true, "grok-build": true, opencode: true },
      servers: [],
      plugins: [],
    },
    ...o,
  };
}

const NOTHING_TO_IMPORT: ImportInfo = { servers: [], prompts: [], problems: [], skipped: [] };

/** A daemon with Tools: `tools.list` answers `now()` (changed by a test), every change answers it too. */
function toolsClient(now: () => ToolsInfo, answer?: (cmd: string) => Promise<unknown> | undefined) {
  let hear: ((e: { type: string; data: unknown }) => void) | null = null;
  const call = vi.fn(async (cmd: string, _args?: unknown) => {
    const given = answer?.(cmd);
    if (given) return given;
    if (cmd === "tools.importable" || cmd === "tools.dismissImport") return NOTHING_TO_IMPORT;
    if (cmd === "tools.import") return { imported: [], skipped: [] };
    if (cmd === "settings.get") return settings;
    if (cmd === "harnesses.list")
      return [
        agent("claude-code", "Claude Code"),
        agent("codex", "Codex"),
        agent("grok-build", "Grok Build"),
      ];
    if (cmd === "tools.signIn") return { url: "https://auth.example/authorize?x=1" };
    if (cmd.startsWith("tools.")) return now();
    return [];
  });
  const subscribe = vi.fn(async (_o: unknown, f: typeof hear) => {
    hear = f;
    return () => {};
  });
  const emit = (type: string, data: unknown) => act(() => hear?.({ type, data }));
  const client = { call, subscribe } as unknown as IonClient;
  return { client, call, emit };
}

const open = async (c: { client: IonClient }) => {
  render(<Settings client={c.client} onOpenIon={() => {}} />);
  await openPage("Connected Apps");
  await screen.findByRole("button", { name: "Add app" });
};

const findRow = async (name: string) =>
  (await screen.findByText(name, { selector: ".tname" })).closest(".trow") as HTMLElement;
const row = (name: string) => screen.getByText(name, { selector: ".tname" }).closest(".trow") as HTMLElement;

// The user, 2026-11-29: what you let out of ion's sandbox (Always, asked when the sandbox blocked it) says so on its
// row (an icon, "Outside the sandbox" on hover); a click keeps it in again.
/** The bar above a Tools tab: its buttons and its one marker. */
const tabsBar = () => within(document.querySelector(".tabs2") as HTMLElement);

// The user, 2026-11-29: one "Use connected apps" switch for every agent's chats, in Tools' header, on by default.
describe("Settings → Tools: Use connected apps", () => {
  it("is one switch by the tabs; off dims the lists and saves", async () => {
    const c = toolsClient(() => info());
    await open(c);
    const sw = tabsBar().getByRole("switch", { name: "Use connected apps" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(sw);
    await waitFor(() => expect(c.call).toHaveBeenCalledWith("settings.set", { patch: { ionTools: false } }));
    expect(tabsBar().getByRole("switch", { name: "Use connected apps" })).toBeTruthy();
  });
});

describe("Settings → Tools: let out of the sandbox", () => {
  it("a server and a hook you let out show it, and a click keeps each in", async () => {
    let now = info();
    now = {
      ...now,
      mcp: now.mcp.map((m) => (m.id === "files" ? { ...m, outside: "none" as const } : m)),
      hooks: now.hooks.map((g) => ({
        ...g,
        hooks: g.hooks.map((h) => ({ ...h, outside: "write" as const })),
      })),
    };
    const c = toolsClient(
      () => now,
      (cmd) => (cmd === "tools.keepInSandbox" ? Promise.resolve({ ok: true }) : undefined),
    );
    await open(c);
    const files = await findRow("files");
    expect(within(row("linear")).queryByRole("button", { name: /in the sandbox/ })).toBeNull();
    const keep = within(files).getByRole("button", { name: "Keep files in the sandbox" });
    // Security review, 2026-11-29: the hover says plainly what it reaches.
    expect(keep.getAttribute("title")).toBe(
      "No sandbox: it could read ion's own files. Click to put it back",
    );
    fireEvent.click(keep);
    await waitFor(() => expect(c.call).toHaveBeenCalledWith("tools.keepInSandbox", { key: "server:files" }));
  });
});

describe("Settings → Tools → Connections", () => {
  it("lists servers from the file, opens the file, and shows a broken file plainly", async () => {
    let now = info({ mcpProblem: "mcp.json: line 3 isn't valid JSON" });
    const c = toolsClient(() => now);
    await open(c);
    expect(await screen.findByText("files", { selector: ".tname" })).toBeTruthy();
    // The user, 2026-11-30: Settings → Tools shows no commands or paths; a row is its name, icon, agents and state marks.
    expect(row("files").textContent).not.toMatch(/npx|@modelcontextprotocol/);
    expect(row("linear").textContent).not.toMatch(/mcp\.linear\.app|\/mcp/);
    expect(within(row("linear")).getByText("New")).toBeTruthy();
    // Quiet settings (the user, 2026-11-29): one marker by the tab's buttons, the problem on hover, not a line.
    expect(tabsBar().getByRole("img", { name: "mcp.json: line 3 isn't valid JSON" })).toBeTruthy();
    expect(screen.queryByText("mcp.json: line 3 isn't valid JSON")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open config file" }));
    expect(openFile).toHaveBeenCalledWith("/home/you/.ion/mcp.json");
    fireEvent.click(within(row("files")).getByRole("switch", { name: "files" }));
    expect(c.call).toHaveBeenCalledWith("tools.setOn", { kind: "mcp", id: "files", on: false });
    // You saved mcp.json in your editor and came back: the list is read again.
    now = info({ mcp: [{ ...info().mcp[0]!, id: "gh", name: "gh" }] });
    fireEvent.focus(window);
    expect(await screen.findByText("gh", { selector: ".tname" })).toBeTruthy();
    expect(screen.queryByText("mcp.json: line 3 isn't valid JSON")).toBeNull();
  });

  it("an OAuth server shows Sign in, then signed in", async () => {
    let now = info();
    const c = toolsClient(() => now);
    await open(c);
    await screen.findByText("linear", { selector: ".tname" });
    fireEvent.click(within(row("linear")).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(openLink).toHaveBeenCalledWith("https://auth.example/authorize?x=1"));
    expect(c.call).toHaveBeenCalledWith("tools.signIn", { id: "linear" });
    const linear = { ...info().mcp[1]!, signedIn: true, on: true } as ToolsInfo["mcp"][number];
    delete linear.needs;
    delete linear.new;
    now = info({ mcp: [info().mcp[0]!, linear] });
    c.emit(EV.toolSignedIn, { id: "linear" });
    await waitFor(() => expect(within(row("linear")).queryByRole("button", { name: "Sign in" })).toBeNull());
    now = info({ mcp: [info().mcp[0]!, { ...linear, needs: "sign in again" }] });
    c.emit(EV.toolNeedsSignIn, { id: "linear" });
    expect(await within(row("linear")).findByRole("button", { name: "Sign in again" })).toBeTruthy();
  });

  it("Add key is masked and never shown again", async () => {
    const keyed = {
      ...info().mcp[1]!,
      id: "search",
      name: "search",
      auth: "apiKey",
      url: "https://search.example/mcp",
      keys: ["TOUR_KEY"],
      missing: ["TOUR_KEY"],
      needs: "key",
    } as ToolsInfo["mcp"][number];
    let now = info({ mcp: [keyed] });
    const c = toolsClient(() => now);
    await open(c);
    await screen.findByText("search", { selector: ".tname" });
    fireEvent.click(within(row("search")).getByRole("button", { name: "Add key" }));
    const box = screen.getByLabelText("TOUR_KEY") as HTMLInputElement;
    expect(box.type).toBe("password");
    fireEvent.change(box, { target: { value: "sk-secret-1" } });
    const k = { ...keyed, needs: undefined, missing: undefined };
    now = info({ mcp: [k as ToolsInfo["mcp"][number]] });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(c.call).toHaveBeenCalledWith("tools.setKey", {
      id: "search",
      name: "TOUR_KEY",
      key: "sk-secret-1",
    });
    await waitFor(() => expect(screen.queryByLabelText("TOUR_KEY")).toBeNull());
    expect(document.body.innerHTML).not.toContain("sk-secret-1");
    expect(within(row("search")).queryByRole("button", { name: "Add key" })).toBeNull();
  });

  // Task review, 2026-11-21 (automated review): the window could open any http page on this computer. Sign-in pages
  // open only over https; a local (http) one shows its address with Copy instead.
  it("a local sign-in page shows its address with Copy, and isn't opened", async () => {
    const local = "http://127.0.0.1:4719/authorize?x=1";
    const c = toolsClient(info, (cmd) =>
      cmd === "tools.signIn" ? Promise.resolve({ url: local }) : undefined,
    );
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    await open(c);
    fireEvent.click(within(await findRow("linear")).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(local)).toBeTruthy();
    expect(openLink).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(local);
  });

  // Task review, 2026-11-21: opening the file (or a sign-in page) failed without a word.
  it("says Couldn't open it when the file or page won't open", async () => {
    vi.mocked(openFile).mockResolvedValueOnce("failed");
    vi.mocked(openLink).mockRejectedValueOnce(new Error("no"));
    await open(toolsClient(info));
    fireEvent.click(await screen.findByRole("button", { name: "Open config file" }));
    expect(await screen.findByText("Couldn't open it")).toBeTruthy();
    fireEvent.click(within(row("linear")).getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(within(row("linear").parentElement!).getAllByText("Couldn't open it")).toBeTruthy(),
    );
  });

  // Task review, 2026-11-21: a refused key cleared what you typed, and Enter with no client ID cleared the secret.
  it("keeps what you typed until it's saved", async () => {
    const keyed = { ...info().mcp[1]!, id: "search", name: "search", missing: ["TOUR_KEY"], needs: "key" };
    const c = toolsClient(
      () => info({ mcp: [keyed as ToolsInfo["mcp"][number]] }),
      (cmd) =>
        cmd === "tools.setKey"
          ? Promise.reject(new ApiCallError("invalid", "That key is too long"))
          : undefined,
    );
    await open(c);
    fireEvent.click(within(await findRow("search")).getByRole("button", { name: "Add key" }));
    const box = screen.getByLabelText("TOUR_KEY") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "sk-too-long" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText("That key is too long")).toBeTruthy();
    expect((screen.getByLabelText("TOUR_KEY") as HTMLInputElement).value).toBe("sk-too-long");
  });

  it("Enter with no client ID keeps the secret", async () => {
    const c = toolsClient(info, (cmd) =>
      cmd === "tools.signIn"
        ? Promise.reject(
            new ApiCallError("invalid", "This server needs a client ID. Register ion with http://x"),
          )
        : undefined,
    );
    await open(c);
    fireEvent.click(within(await findRow("linear")).getByRole("button", { name: "Sign in" }));
    const secret = (await screen.findByLabelText("Client secret")) as HTMLInputElement;
    fireEvent.change(secret, { target: { value: "s3cret" } });
    fireEvent.keyDown(secret, { key: "Enter" });
    expect((screen.getByLabelText("Client secret") as HTMLInputElement).value).toBe("s3cret");
  });
});

// The user, 2026-11-20: "it should be hooks, showing all available events regardless if we have hooks, and of course,
// auto-approval hook should be listed as built-in, so it cannot be removed"; "hooks do not need a test button".
// The user, 2026-11-21: "yes, add both to Task 10" — each server's row opens its tools, each with "Ions can use".
describe("Settings → Tools → Connections: Ions can use", () => {
  it("a server that's on opens its tools, each with an Ions can use switch", async () => {
    let tools = {
      tools: [
        { name: "search", description: "Search files", readOnly: true, ions: true },
        { name: "write", description: "Write a file", readOnly: false, ions: false, changed: true },
      ],
    };
    const c = toolsClient(
      () => info(),
      (cmd) => {
        if (cmd === "tools.serverTools") return Promise.resolve(tools);
        return cmd === "tools.setIonUse" ? Promise.resolve({ ok: true }) : undefined;
      },
    );
    await open(c);
    fireEvent.click(within(await findRow("files")).getByRole("button", { name: "Tools of files" }));
    expect(c.call).toHaveBeenCalledWith("tools.serverTools", { id: "files" });
    const search = await findRow("search");
    expect(within(search).getByText("Search files")).toBeTruthy();
    expect(
      within(search).getByRole("switch", { name: "Ions can use search" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(within(row("write")).getByRole("img", { name: /^Changed/ })).toBeTruthy();
    tools = {
      tools: [{ ...tools.tools[0]! }, { ...tools.tools[1]!, ions: true, changed: undefined as never }],
    };
    fireEvent.click(within(row("write")).getByRole("switch", { name: "Ions can use write" }));
    expect(c.call).toHaveBeenCalledWith("tools.setIonUse", { id: "files", tool: "write", on: true });
    await waitFor(() => expect(within(row("write")).queryByRole("img", { name: /^Changed/ })).toBeNull());
  });
});

// Task 5 review, 2026-11-21: with the keychain locked, ion can't check what you turned on, so everything read
// "Changed" as if its files had changed. It reads Can't check instead.
describe("Settings → Tools with a locked keychain", () => {
  it("a locked keychain reads Can't check, not Changed", async () => {
    const base = info();
    const server = { ...base.mcp[0]!, on: false };
    const hooks = base.hooks.map((g) =>
      g.event === FINISHED ? { ...g, hooks: [{ ...g.hooks[0]!, on: false, changed: true as const }] } : g,
    );
    const skills = [{ ...base.skills[0]!, new: undefined, changed: true as const }];
    const now = info({ keychainProblem: "ion can't read your keychain", mcp: [server], hooks, skills });
    await open(toolsClient(() => now));
    expect(await within(row("files")).findByRole("img", { name: /^Can't check/ })).toBeTruthy();
    expect(tabsBar().getByRole("img", { name: "ion can't read your keychain" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: /^Changed/ })).toBeNull();
  });
});

// The user, 2026-11-21: agents add MCP servers, skills and hooks with ion's commands, "just not auto on"; a row an
// agent added says where it came from and which chat added it.
describe("Settings → Tools: what a chat's agent added", () => {
  const added = () =>
    info({
      mcp: [
        {
          ...(info().mcp[1] as Extract<ToolsInfo["mcp"][number], { transport: "http" }>),
          id: "github",
          name: "github",
          url: "https://api.githubcopilot.com/mcp/",
          origin: {
            // Task review, 2026-11-21: a registry id opens the server's repo, not the registry's JSON.
            source: "io.github.github/github-mcp-server",
            link: "https://github.com/github/github-mcp-server",
            by: "agent",
            chatId: "c7",
            chatTitle: "Add GitHub tools",
            at: ago(MINUTE),
          },
        },
        { ...info().mcp[0]!, origin: { by: "agent", chatId: "c8", at: ago(MINUTE) } },
      ],
    });

  it("an agent-added row shows its source and chat", async () => {
    const c = toolsClient(added);
    await open(c);
    const gh = await findRow("github");
    expect(within(gh).getByText("New")).toBeTruthy();
    expect(within(gh).getByText("Add GitHub tools")).toBeTruthy();
    fireEvent.click(within(gh).getByRole("button", { name: "Source" }));
    expect(openLink).toHaveBeenCalledWith("https://github.com/github/github-mcp-server");
    expect(within(row("files")).getByText("Unknown source")).toBeTruthy();
    expect(within(row("files")).getByText("A chat")).toBeTruthy();
    // A row you added yourself, with no source, says nothing about where it came from.
    expect(within(row("files")).queryByRole("button", { name: "Source" })).toBeNull();
  });

  it("a chat's link opens Settings → Tools at its row", async () => {
    const c = toolsClient(added);
    render(<Settings client={c.client} onOpenIon={() => {}} at={{ kind: "mcp", name: "github" }} />);
    const gh = await findRow("github");
    expect(gh.className).toBe("trow at");
    expect(row("files").className).toBe("trow");
  });
});
// Dec 2026 performance review: the catalog and imports ran before a connection was requested.
it("offers packages and opens chat for new apps", async () => {
  const c = toolsClient(() => info({}));
  const openIon = vi.fn();
  render(<Settings client={c.client} onOpenIon={openIon} />);
  await openPage("Connected Apps");
  fireEvent.click(await screen.findByRole("button", { name: "Discover" }));
  const add = await screen.findByRole("button", { name: "Install GitHub" });
  expect(screen.queryByRole("button", { name: "Add URL" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "Browser" } });
  expect(screen.queryByRole("button", { name: "Install GitHub" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "All" } });
  fireEvent.change(screen.getByLabelText("Search apps"), { target: { value: "Git" } });
  expect(screen.queryByRole("button", { name: "Install Playwright" })).toBeNull();
  expect(add).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Install GitHub" }));
  expect(c.call).toHaveBeenCalledWith("plugins.add", { source: "builtin:github" });
  fireEvent.click(screen.getByRole("button", { name: "Add app" }));
  expect(openIon).toHaveBeenCalledWith("chief");
});

// Dec 2026: only verified launch configurations carry a vendor mark.
it("uses local marks for presets and leaves namesakes unbranded", async () => {
  const c = toolsClient(() => info());
  await open(c);
  expect((await findRow("files")).querySelector("img[src^='/marks/']")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Discover" }));
  for (const id of ["github", "playwright"]) {
    expect(document.querySelector(`img[src="/marks/${id}.svg"]`)).toBeTruthy();
  }
});

// Dec 16: the native tour stalled before either the presets or installed apps appeared.
it("separates discovery and installed apps without checking credentials on focus", async () => {
  const c = toolsClient(() => ({
    ...info(),
    previewApps: [{ name: "sample", source: "chat:Other", setup: true }],
  }));
  await open(c);
  fireEvent.click(screen.getByRole("button", { name: "Discover" }));
  expect(await screen.findByText("Playwright")).toBeTruthy();
  expect(screen.getByText("sample")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Installed" }));
  expect(await screen.findByText("sample")).toBeTruthy();
  expect(screen.queryByText("Playwright")).toBeNull();
  fireEvent.focus(window);
  expect(c.call).not.toHaveBeenCalledWith("tools.list", {});
  expect(c.call).not.toHaveBeenCalledWith("plugins.list", {});
});

// Dec 16, user report: install opened another wizard and let a second click queue work.
it("shows progress once, then lets a failed install retry", async () => {
  const install = vi
    .fn()
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValue({ name: "github", source: "builtin:github", parts: [] });
  const c = toolsClient(
    () => ({ ...info(), previewApps: [] }),
    (cmd) => (cmd === "plugins.add" ? install() : undefined),
  );
  await open(c);
  fireEvent.click(await screen.findByText("Discover"));
  const b = await screen.findByRole("button", { name: "Install GitHub" });
  fireEvent.click(b);
  fireEvent.click(b);
  expect(b.getAttribute("aria-busy")).toBe("true");
  expect(await screen.findByText("Something went wrong")).toBeTruthy();
  expect(install).toHaveBeenCalledTimes(1);
  fireEvent.click(b);
  expect(await screen.findByText(/GitHub sign-in is unavailable/)).toBeTruthy();
  expect(screen.queryByLabelText("GitHub personal access token")).toBeNull();
  expect(install).toHaveBeenCalledTimes(2);
});

// Dec 16: installed apps disappeared from Discover and lacked a direct uninstall control.
it("keeps Discover free of parts and shows the bundle in Installed", async () => {
  const c = toolsClient(() => ({
    ...info(),
    mcp: [],
    previewApps: [
      {
        name: "github",
        source: "builtin:github",
        setup: false,
        mcpOff: true,
        parts: [{ kind: "mcp", id: "mcp:github" }],
      },
    ],
  }));
  await open(c);
  fireEvent.click(await screen.findByText("Discover"));
  expect(screen.queryByRole("button", { name: /View GitHub|GitHub components/ })).toBeNull();
  expect(screen.queryByText("MCP server")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Installed" }));
  // Dec 16: blocked apps lost their switch, and only the chevron opened the row.
  const row = await screen.findByRole("button", { name: "GitHub components" });
  expect(screen.getByRole("switch", { name: "Enable GitHub" }).getAttribute("aria-checked")).toBe("false");
  expect(row.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("button", { name: "Uninstall GitHub" })).toBeNull();
  fireEvent.click(screen.getByText("GitHub"));
  expect(row.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("heading", { name: "MCP" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Skills" })).toBeNull();
  expect(screen.queryByText("MCP server")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Uninstall GitHub" }));
  expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  expect(c.call).not.toHaveBeenCalledWith("plugins.remove", expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "GitHub components" }));
  fireEvent.click(screen.getByRole("button", { name: "Discover" }));
  expect(screen.queryByRole("button", { name: "Playwright components" })).toBeNull();
  expect(screen.queryByText(/@playwright\/mcp/)).toBeNull();
  expect(c.call).not.toHaveBeenCalledWith("plugins.add", expect.anything());
});

// Dec 16: a registered client opens GitHub only after an explicit action. Closing cancels polling.
it("starts and cancels GitHub browser sign-in without a key field", async () => {
  const c = toolsClient(
    () => ({ ...info(), mcp: [], githubOAuth: true, previewApps: [] }),
    (cmd) => {
      if (cmd === "plugins.add")
        return Promise.resolve({ name: "github", source: "builtin:github", parts: [] });
      if (cmd === "plugins.github")
        return Promise.resolve({
          state: "pending",
          id: "flow",
          url: "https://github.com/login/oauth/authorize?state=fixture",
          wait: 5,
        });
      return undefined;
    },
  );
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "Install GitHub" }));
  await waitFor(() => expect(openLink).toHaveBeenCalled());
  expect(screen.getByRole("button", { name: "Discover" }).getAttribute("aria-pressed")).toBe("true");
  expect(openLink).toHaveBeenCalledWith("https://github.com/login/oauth/authorize?state=fixture");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(c.call).toHaveBeenCalledWith("plugins.github", { action: "cancel", id: "flow" });
});

// Dec 16, user report: local Playwright exposed unrelated credential controls.
it("keeps local Playwright setup free of account controls", async () => {
  const c = toolsClient(() => ({
    ...info(),
    mcp: [],
    previewApps: [{ name: "playwright", source: "builtin:playwright", setup: false }],
  }));
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "Installed" }));
  fireEvent.click(await screen.findByRole("button", { name: "Playwright components" }));
  expect(screen.queryByText(/Manage access|Add key|Sign in/)).toBeNull();
});

// Dec 16: the Installed screen listed skill IDs without any readable instructions.
it("reads the actual skill without remote images or active links", async () => {
  const c = toolsClient(
    () => ({
      ...info(),
      mcp: [],
      previewApps: [
        { name: "shop", source: "chat:Other", setup: false, parts: [{ kind: "skill", id: "skill:shop" }] },
      ],
    }),
    (cmd) => {
      if (cmd === "plugins.list")
        return Promise.resolve([
          {
            name: "shop",
            parts: [{ kind: "skill", id: "skill:shop", runsIn: "ion", on: false, uses: [], hash: "abc" }],
          },
        ]);
      return cmd === "plugins.guide"
        ? Promise.resolve([
            {
              name: "shop",
              id: "skill:shop",
              description: "Check each shipment",
              body: "## Ship safely\n\n[Read](https://example.com) ![image](https://example.com/x)",
            },
          ])
        : undefined;
    },
  );
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "Installed" }));
  fireEvent.click(await screen.findByRole("button", { name: "shop components" }));
  // Dec 16: long instructions used to push the rest of the app out of view.
  // jsdom has no native dialog methods. Native focus and Escape are checked in the tour.
  const popup = await waitFor(() => {
    const node = document.querySelector("dialog.skill-guide");
    if (!(node instanceof HTMLDialogElement)) throw new Error("Missing skill dialog");
    return node;
  });
  popup.showModal = () => popup.setAttribute("open", "");
  popup.close = () => {
    popup.removeAttribute("open");
    fireEvent(popup, new Event("close"));
  };
  const read = await screen.findByRole("button", { name: "Read Skill · shop" });
  read.focus();
  fireEvent.click(read);
  expect(await screen.findByRole("dialog", { name: "shop" })).toBeTruthy();
  expect(await screen.findByText("Check each shipment")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Skills" })).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "Ship safely" })).toBeTruthy();
  expect(document.querySelector(".md img,.md a")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close skill" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(read);
  expect(read.getAttribute("aria-expanded")).toBe("false");
});

// QA, Dec 16: a blocked custom app had no action, and a paused one hid all parts.
it("keeps component identities when paused and exposes access when blocked", async () => {
  const parts = [
    { kind: "mcp", id: "mcp:shop" },
    { kind: "skill", id: "skill:shop" },
  ];
  const c = toolsClient(() => ({
    ...info(),
    mcp: [],
    previewApps: [
      { name: "shop", source: "chat:Other", setup: true, parts },
      { name: "parked", source: "chat:Other", setup: true, disabled: true, parts },
    ],
  }));
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "Installed" }));
  // Native UX review, Dec 16: a second click on the warning merely closed the access controls.
  fireEvent.click(screen.getByRole("button", { name: "Review shop access" }));
  expect(screen.queryByRole("button", { name: "Review shop access" })).toBeNull();
  const shop = screen.getByRole("button", { name: "shop components" });
  expect(shop.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(shop);
  expect(screen.getByRole("button", { name: "Review shop access" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "parked components" }));
  expect(screen.getByRole("switch", { name: "Skill · shop" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("switch", { name: "MCP · shop" }).hasAttribute("disabled")).toBe(true);
});

// UI review, Dec 16: a custom package named github hid the real preset.
it("distinguishes a custom namesake from the official GitHub app", async () => {
  const c = toolsClient(() => ({
    ...info(),
    mcp: [],
    previewApps: [{ name: "github", source: "chat:Other", setup: false }],
  }));
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "Discover" }));
  expect(screen.getByText("GitHub")).toBeTruthy();
  expect(screen.getByText("Name in use")).toBeTruthy();
});

// Dec 18, UX review: a manual GitHub URL inherited the built-in account controls from its logo.
it.each([false, true])("isolates GitHub aliases (built-in installed=%s)", async (installed) => {
  const alias = { ...info().mcp[1]!, name: "work", id: "work", mark: "github" as const, on: true };
  const app = { name: "github", source: "builtin:github", setup: false, githubLogin: "fixture" };
  const c = toolsClient(() => info({ mcp: [alias], githubOAuth: true, previewApps: installed ? [app] : [] }));
  await open(c);
  const row = await screen.findByRole("button", { name: "work components" });
  expect(row.id).toBe("");
  expect(screen.queryAllByRole("button", { name: "Switch GitHub account" })).toHaveLength(Number(installed));
  expect(c.call).not.toHaveBeenCalledWith("plugins.github", expect.objectContaining({ action: "identity" }));
  fireEvent.click(row);
  expect(screen.queryByRole("button", { name: "Sign out of GitHub" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Discover" }));
  expect(!!screen.queryByRole("button", { name: "Install GitHub" })).toBe(!installed);
});

// Dec 16: expanding a retained server exposed the old server card and unrelated controls.
it("shows only the retained connection in an open MCP group", async () => {
  const c = toolsClient(() => info({ previewApps: [] }));
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "files components" }));
  expect(await screen.findByRole("heading", { name: "MCP" })).toBeTruthy();
  expect(document.querySelector(".app-parts .group")).toBeNull();
  expect(screen.queryByText(/npx|server-filesystem/)).toBeNull();
});

// Dec 16: hook failure policy looked like a second enable switch, and no effect was explained.
it("puts package hooks only in Hooks and approves the displayed version once", async () => {
  const hook = {
    id: "hook:PreToolUse",
    kind: "hook",
    event: "PreToolUse",
    runsIn: "ion",
    on: false,
    uses: [],
    hash: "abc",
    hookEffect: "Blocks matching tool calls.",
  };
  const pkg = { name: "guard", source: "chat:Other", parts: [hook], setup: false };
  const c = toolsClient(
    () => info({ mcp: [], previewApps: [pkg] }),
    (cmd) => {
      if (cmd === "plugins.list") return Promise.resolve([pkg]);
      return cmd === "plugins.setPart"
        ? Promise.resolve({ ...pkg, parts: [{ ...hook, on: true }] })
        : undefined;
    },
  );
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "guard components" }));
  expect(screen.queryByText("Before a tool runs")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Hooks" }));
  expect(await screen.findByText("Blocks matching tool calls.")).toBeTruthy();
  expect(screen.queryByRole("switch", { name: "Refuse if it fails" })).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: /guard.*Before a tool runs/ }));
  await waitFor(() =>
    expect(c.call.mock.calls.filter(([cmd]) => cmd === "plugins.setPart")).toEqual([
      ["plugins.setPart", { name: "guard", part: hook.id, on: true, hash: "abc" }],
    ]),
  );
});

// Dec 16: the Playwright switch led to another Allow button for the very same scope.
it("approves Playwright once from its only switch", async () => {
  const server = { kind: "mcp", id: "mcp:playwright", on: false };
  const app = {
    name: "playwright",
    source: "builtin:playwright",
    setup: false,
    mcpOff: true,
    parts: [server],
  };
  const c = toolsClient(
    () => info({ mcp: [], previewApps: [app] }),
    (cmd) =>
      cmd === "plugins.setPart" ? Promise.resolve({ ...app, parts: [{ ...server, on: true }] }) : undefined,
  );
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "Playwright components" }));
  expect(screen.queryByRole("switch", { name: "Playwright MCP" })).toBeNull();
  expect(screen.getByText(/Runs locally/)).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Enable Playwright" }));
  await waitFor(() =>
    expect(c.call.mock.calls.filter(([cmd]) => cmd === "plugins.setPart")).toEqual([
      ["plugins.setPart", { name: "playwright", part: server.id, on: true, confirm: true }],
    ]),
  );
  expect(screen.queryByText("Allow")).toBeNull();
});

// Dec 16: backing out of an executable install must leave its approval untouched.
it("cancels the Playwright permission without a grant", async () => {
  const c = toolsClient(
    () => info({ mcp: [], previewApps: [] }),
    (cmd) =>
      cmd === "plugins.add"
        ? Promise.resolve({
            name: "playwright",
            source: "builtin:playwright",
            parts: [{ kind: "mcp", id: "mcp:playwright", on: false }],
          })
        : undefined,
  );
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "Install Playwright" }));
  fireEvent.click(await screen.findByRole("button", { name: "Back" }));
  expect(c.call.mock.calls.filter(([cmd]) => cmd === "plugins.setPart")).toHaveLength(0);
});

// Dec 16, user report: cancellation and denied credentials looked like a completed install.
it("resumes a staged GitHub installation from Discover without adding it twice", async () => {
  let ready = false;
  const preview = () => ({
    name: "github",
    source: "builtin:github",
    setup: !ready,
    parts: [{ kind: "mcp", id: "mcp:github", on: ready }],
  });
  const auth = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue({ state: "connected" });
  const c = toolsClient(
    () => info({ mcp: [], githubOAuth: true, previewApps: [preview()] }),
    (cmd) => {
      if (cmd === "plugins.github") return auth();
      if (cmd === "plugins.setPart") {
        ready = true;
        return Promise.resolve(preview());
      }
    },
  );
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "Installed" }));
  expect(screen.queryByRole("button", { name: "GitHub components" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Discover" }));
  fireEvent.click(await screen.findByRole("button", { name: "Install GitHub" }));
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await waitFor(() => expect(ready).toBe(true));
  expect(c.call.mock.calls.filter(([cmd]) => cmd === "plugins.add")).toHaveLength(0);
  expect(c.call.mock.calls.filter(([cmd]) => cmd === "plugins.setPart")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Installed" }));
  expect(await screen.findByRole("button", { name: "GitHub components" })).toBeTruthy();
});

// QA, Dec 16: expiry requires fresh sign-in, not another installation.
it("keeps uninstall reachable for previously approved GitHub when authorization expires", async () => {
  const pkg = {
    name: "github",
    source: "builtin:github",
    setup: true,
    mcpOff: false,
    parts: [{ kind: "mcp", id: "mcp:github", on: true }],
  };
  const c = toolsClient(() => info({ mcp: [], githubOAuth: true, previewApps: [pkg] }));
  await open(c);
  expect(await screen.findByRole("button", { name: "Sign in with GitHub" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "GitHub components" }));
  expect(screen.getByRole("button", { name: "Sign in with GitHub" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Uninstall GitHub" })).toBeTruthy();
  expect(c.call).not.toHaveBeenCalledWith("plugins.github", expect.anything());
});

// QA, Dec 16: Cancel could dismiss an activation that had already been committed.
it("ends cancellation when GitHub is authorized and submits the reviewed hash once", async () => {
  const pkg = {
    name: "github",
    source: "builtin:github",
    setup: true,
    parts: [{ kind: "mcp", id: "mcp:github", hash: "seen", on: false }],
  };
  const c = toolsClient(
    () => info({ mcp: [], githubOAuth: true, previewApps: [pkg] }),
    (cmd) => {
      if (cmd === "plugins.github") return Promise.resolve({ state: "connected" });
      if (cmd === "plugins.setPart") return new Promise(() => {});
    },
  );
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "Install GitHub" }));
  await waitFor(() =>
    expect(c.call).toHaveBeenCalledWith("plugins.setPart", expect.objectContaining({ hash: "seen" })),
  );
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
});

async function openGithubTools(actions: () => Promise<string[]>, expired = () => false) {
  const c = toolsClient(
    () => ({
      ...info(),
      mcp: [],
      previewApps: [
        {
          name: "github",
          source: "builtin:github",
          setup: expired(),
          parts: [{ kind: "mcp", id: "mcp:github", on: true }],
        },
      ],
    }),
    (cmd) => (cmd === "plugins.actions" ? actions() : undefined),
  );
  await open(c);
  fireEvent.click(await screen.findByText("Installed"));
  fireEvent.click(await screen.findByRole("button", { name: "GitHub components" }));
  expect(c.call).not.toHaveBeenCalledWith("plugins.actions", expect.anything());
  return c;
}

// Dec 16, user: Installed showed only the server, hiding its available tools.
it("lists MCP actions only on explicit expansion, separately from skills", async () => {
  const c = await openGithubTools(() => Promise.resolve(["get_file_contents"]));
  const button = screen.getByRole("button", { name: "GitHub tools" });
  fireEvent.click(button);
  expect(await screen.findByText("Get file contents")).toBeTruthy();
  expect(c.call).toHaveBeenCalledWith("plugins.actions", { name: "github", part: "mcp:github" });
  fireEvent.click(button);
  expect(screen.queryByText("Get file contents")).toBeNull();
});

// QA Dec 16: the master switch claimed access was off after a rejected write.
it("holds the last saved access until the daemon confirms", async () => {
  let reject!: (e: Error) => void;
  const pending = new Promise<never>((_, r) => {
    reject = r;
  });
  const c = toolsClient(info, (cmd) => (cmd === "settings.set" ? pending : undefined));
  await open(c);
  const sw = tabsBar().getByRole("switch", { name: "Use connected apps" });
  fireEvent.click(sw);
  const busy = sw.hasAttribute("disabled");
  await act(async () => reject(new Error("not saved")));
  expect(sw.getAttribute("aria-checked")).toBe("true");
  expect(busy).toBe(true);
  expect(sw.hasAttribute("disabled")).toBe(false);
});
// QA Dec 16: resuming a disabled app approved a hook outside the Hooks tab.
it.each(["hook", "mcp"])("resumes without approving an unreviewed %s", async (kind) => {
  const pkg = {
    name: "guard",
    source: "chat:Other",
    parts: [{ kind, id: kind + ":guard", on: false }],
    setup: false,
    disabled: true,
  };
  const c = toolsClient(() => info({ mcp: [], previewApps: [pkg] }));
  await open(c);
  fireEvent.click(await screen.findByRole("switch", { name: "Enable guard" }));
  await waitFor(() =>
    expect(c.call).toHaveBeenCalledWith("plugins.setEnabled", { name: "guard", enabled: true }),
  );
  expect(c.call).not.toHaveBeenCalledWith("plugins.setPart", expect.anything());
});
// Dec 16 UI review: a failed read displayed "No installed hooks".
it("can retry a failed hook inventory", async () => {
  const list = vi.fn().mockRejectedValue(new Error("offline"));
  const c = toolsClient(info, (cmd) => (cmd === "plugins.list" ? list() : undefined));
  await open(c);
  fireEvent.click(screen.getByRole("button", { name: "Hooks" }));
  const retry = await screen.findByRole("button", { name: "Retry" });
  list.mockResolvedValue([]);
  fireEvent.click(retry);
  expect(await screen.findByText("No installed hooks")).toBeTruthy();
});

// QA Dec 17: discovery kept retrying a grant the daemon had already marked expired.
it.each([true, false])("refreshes GitHub setup on discovery failure, collapsed=%s", async (collapse) => {
  let expired = false;
  let reject!: () => void;
  const pending = new Promise<string[]>((_, fail) => {
    reject = () => fail(Error("Couldn’t load tools"));
  });
  const c = await openGithubTools(
    () => pending,
    () => expired,
  );
  expect(screen.queryByRole("button", { name: "Sign in with GitHub" })).toBeNull();
  const button = screen.getByRole("button", { name: "GitHub tools" });
  fireEvent.click(button);
  if (collapse) fireEvent.click(button);
  expired = true;
  c.emit(EV.toolNeedsSignIn, { id: "plugin:github:github" });
  reject();
  expect(await screen.findByRole("button", { name: "Sign in with GitHub" })).toBeTruthy();
  expect(screen.queryByText("Retry")).toBeNull();
});

// Dec 17: the active GitHub account and an explicit switch belong only in Installed.
it("switches GitHub accounts without approving the plugin again", async () => {
  let githubLogin = "fixture-a";
  const c = toolsClient(
    () =>
      info({
        mcp: [],
        githubOAuth: true,
        previewApps: [
          {
            name: "github",
            source: "builtin:github",
            setup: false,
            githubLogin,
            parts: [{ kind: "mcp", id: "mcp:github", on: true }],
          },
        ],
      }),
    (cmd) => {
      if (cmd === "plugins.github") {
        githubLogin = "fixture-b";
        return Promise.resolve({ state: "connected" });
      }
    },
  );
  await open(c);
  fireEvent.click(await screen.findByText("Discover"));
  expect(screen.queryByText("@fixture-a")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Installed" }));
  expect(await screen.findByText("@fixture-a")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Switch GitHub account" }));
  expect(await screen.findByText("@fixture-b")).toBeTruthy();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Switch GitHub account");
  expect(document.activeElement?.getAttribute("aria-describedby")).toBe("github-login");
  fireEvent.click(screen.getByRole("button", { name: "GitHub components" }));
  fireEvent.click(screen.getByRole("button", { name: "Sign out of GitHub" }));
  expect(c.call).toHaveBeenCalledWith("tools.signOut", { id: "plugin:github:github" });
  expect(c.call).toHaveBeenCalledWith("plugins.github", expect.objectContaining({ action: "switch" }));
  expect(c.call).not.toHaveBeenCalledWith("plugins.setPart", expect.anything());
});

// Dec 17: a missing GitHub name should arrive while the user is already browsing tools.
it("fills a missing GitHub name without reopening sign-in or resetting tools", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let found = false;
  let login = "fixture-existing";
  let attempts = 0;
  const c = toolsClient(
    () =>
      info({
        mcp: [],
        githubOAuth: true,
        previewApps: [
          {
            name: "github",
            source: "builtin:github",
            setup: false,
            parts: [{ kind: "mcp", id: "mcp:github", on: true }],
            ...(found ? { githubLogin: login } : {}),
          },
        ],
      }),
    (cmd) => {
      if (cmd === "plugins.actions") return Promise.resolve(["get_file_contents"]);
      if (cmd === "plugins.github")
        return pending.then(() => {
          if (++attempts === 1) return { state: "unavailable" };
          found = true;
          return { state: "connected" };
        });
    },
  );
  await open(c);
  fireEvent.click(await screen.findByRole("button", { name: "GitHub components" }));
  const button = screen.getByRole("button", { name: "GitHub tools" });
  fireEvent.click(button);
  button.focus();
  expect(await screen.findByText("Get file contents")).toBeTruthy();
  expect(c.call).toHaveBeenCalledWith("plugins.github", { action: "identity" });
  await act(async () => finish());
  fireEvent.focus(window);
  expect(await screen.findByText("@fixture-existing")).toBeTruthy();
  expect(document.activeElement).toBe(button);
  expect(screen.getByText("Get file contents")).toBeTruthy();
  expect(c.call.mock.calls.filter(([cmd]) => cmd === "plugins.github")).toHaveLength(2);
  login = "fixture-other";
  c.emit(EV.toolSignedIn, { id: "plugin:github:github" });
  expect(await screen.findByText("@fixture-other")).toBeTruthy();
  expect(screen.queryByText("Get file contents")).toBeNull();
});
