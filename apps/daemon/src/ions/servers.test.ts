import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { GITHUB_MCP } from "@ion/schema";
import { describe, expect, it, vi } from "vitest";
import * as client from "../gateway/client.js";
import type { LocalUpstream } from "../gateway/index.js";
import { setIonUse } from "../tools/ion-use.js";
import { callLimit, IonServers } from "./servers.js";

const TOOLS = [
  { name: "search", description: "Search", annotations: { readOnlyHint: true } },
  { name: "remove", description: "Remove a note" },
];

/** A local server as ion's bridge serves it: tools/list, and tools/call echoing what it got. */
const local = (): LocalUpstream & { calls: unknown[] } => {
  const calls: unknown[] = [];
  return {
    calls,
    send: async (m: unknown) => {
      const { id, method, params } = m as { id: number; method: string; params: unknown };
      calls.push({ method, params });
      return { jsonrpc: "2.0", id, result: method === "tools/list" ? { tools: TOOLS } : {} };
    },
  };
};

function setup(
  verdict: "allow" | "deny" | "unsure" = "allow",
  ionUse: string[] = [],
  own: string[] = [],
  reserved: string[] = [],
) {
  const home = mkdtempSync(join(tmpdir(), "ion-ionsrv-"));
  const configFile = join(home, "config.toml");
  saveUserConfig(configFile, { ...DEFAULT_CONFIG, tools: { ...DEFAULT_CONFIG.tools, ionUse } });
  const judge = vi.fn(async () => ({ verdict, reason: verdict === "allow" ? "only reads" : "it deletes" }));
  const up = local();
  const s = new IonServers({
    configFile,
    dataDir: join(home, "data"),
    judge,
    servers: async () => ({
      specs: [
        {
          name: "notes",
          transport: "stdio",
          command: "notes-mcp",
          args: [],
          env: { NOTES_KEY: "sekrit-123456" },
        },
      ],
      skipped: [],
      secrets: ["sekrit-123456"],
      fresh: {},
      refs: ["NOTES_KEY"],
    }),
    local: () => up,
    ownNames: async () => own,
    reservedNames: () => reserved,
  });
  return { s, judge, up, configFile };
}
const call = (toolName: string, input: Record<string, unknown> = { q: "kiwi" }) => ({
  toolName,
  kind: "mcp",
  mcpServer: "notes",
  summary: `${toolName} (notes)`,
  input,
});

// The user, 2026-11-21: "Read-only use" — ions call a server's tool only when it only reads; writes are refused.
describe("ions and your servers", () => {
  it("an ion's turn gets ion's URLs and its turn key, never a key of yours", async () => {
    const { s } = setup();
    const given = await s.open(
      "turn_1",
      { url: "https://ion.test/mcp", key: "k".repeat(64) },
      { http: true },
    );
    expect(given.servers).toEqual([
      {
        name: "notes",
        transport: "http",
        url: "https://ion.test/mcp/s/notes",
        headers: { Authorization: `Bearer ${"k".repeat(64)}` },
      },
    ]);
    expect(JSON.stringify(given.servers)).not.toContain("sekrit");
    expect(given.envDrop).toEqual({ names: ["NOTES_KEY"], values: ["sekrit-123456"] });
    expect(s.upstream("turn_1", "notes")).not.toBeNull();
    await s.close("turn_1");
    expect(s.upstream("turn_1", "notes")).toBeNull();
  });

  it("an ion can call a read-only MCP tool", async () => {
    const { s, judge } = setup("allow");
    await s.open("turn_1", { url: "https://x.test/mcp", key: "k" }, { http: true });
    expect(await s.gate("turn_1", call("search"), "what's in my notes?")).toEqual({ decision: "allow" });
    expect(judge).toHaveBeenCalledWith(
      expect.objectContaining({ text: "what's in my notes?", onlyReads: true }),
    );
  });

  // Dec 18, native GitHub: a denied search lost the judge’s reason.
  it("keeps the judge’s reason for the agent when a call is denied", async () => {
    const off = setup("allow");
    await off.s.open("turn_1", { url: "https://x.test/mcp", key: "k" }, { http: true });
    const r = await off.s.gate("turn_1", call("remove"), "tidy my notes");
    expect(r).toEqual({ decision: "deny", reason: "That tool isn't on for ions" });
    expect(off.judge).not.toHaveBeenCalled();
    const no = setup("deny");
    await no.s.open("turn_1", { url: "https://x.test/mcp", key: "k" }, { http: true });
    expect(await no.s.gate("turn_1", call("search"), "x")).toEqual({
      decision: "deny",
      reason: "it deletes",
    });
    const unsure = setup("unsure");
    await unsure.s.open("turn_1", { url: "https://x.test/mcp", key: "k" }, { http: true });
    expect((await unsure.s.gate("turn_1", call("search"), "x")).reason).toBe(
      "ion isn't sure it only reads (it deletes)",
    );
    // Your switch turns an unlabelled tool on for ions.
    const yours = setIonUse([], "notes", TOOLS[1]!, true);
    const on = setup("allow", yours);
    await on.s.open("turn_1", { url: "https://x.test/mcp", key: "k" }, { http: true });
    expect(await on.s.gate("turn_1", call("remove"), "x")).toEqual({ decision: "allow" });
  });

  it("an ion's call with a long text or an encoded blob is refused", async () => {
    expect(callLimit({ q: "kiwi" })).toBeNull();
    expect(callLimit({ q: "a".repeat(201) })).toBe("That's too long for an ion's call");
    expect(callLimit({ q: `x ${"QUJD".repeat(10)}` })).toBe("That looks like encoded data");
    expect(callLimit({ q: "0123456789abcdef".repeat(3) })).toBe("That looks like encoded data");
    expect(callLimit({ list: Array.from({ length: 30 }, () => "word ".repeat(19)) })).toBe(
      "That's too long for an ion's call",
    );
    const { s, judge } = setup("allow");
    await s.open("turn_1", { url: "https://x.test/mcp", key: "k" }, { http: true });
    expect((await s.gate("turn_1", call("search", { q: "z".repeat(300) }), "x")).decision).toBe("deny");
    expect(judge).not.toHaveBeenCalled();
  });
});

// Task review, 2026-11-21: Grok also loads its own config.toml servers, so an ion's call to Grok's own server named
// like one of yours passed the hook as yours and skipped ion's read-only gate.
describe("an agent's own server named like yours", () => {
  it("an ion's call to an agent's own server named like yours is refused", async () => {
    const { s } = setup("allow", [], ["notes"]);
    const ion = { url: "https://ion.test/mcp", key: "k" };
    const given = await s.forTurn("turn_1", ion, { id: "grok-build", mcpTransports: { http: true } }, false);
    expect(given).toEqual([]);
    expect(s.names("turn_1")).toEqual([]);
    expect((await s.gate("turn_1", call("search"), "x")).decision).toBe("deny");
    expect(s.own("turn_1")).toEqual(["notes"]);
  });
});

// Task review, 2026-11-21: a tool's first look (by the gate, not only Settings) is kept, so a later change turns it off.
describe("a tool's first look", () => {
  it("is kept when the gate first sees it, and a later change turns it off for ions", async () => {
    const { s, configFile } = setup("allow");
    await s.open("turn_1", { url: "https://x.test/mcp", key: "k" }, { http: true });
    expect(await s.gate("turn_1", call("search"), "x")).toEqual({ decision: "allow" });
    const { loadUserConfig } = await import("@ion/config");
    expect(loadUserConfig(configFile).config.tools.ionUse.some((e) => e.startsWith("notes/search@"))).toBe(
      true,
    );
  });
});

// Task review, 2026-11-21: an ion's call the judge couldn't decide says so; an ion's unsure counts toward "often unsure".
describe("the judge on an ion's call", () => {
  it("says ion couldn't decide, and tells the log of unsure answers", async () => {
    const told: string[] = [];
    const home = mkdtempSync(join(tmpdir(), "ion-ionsrv-"));
    const configFile = join(home, "config.toml");
    saveUserConfig(configFile, DEFAULT_CONFIG);
    const make = (v: { verdict: "deny" | "unsure"; reason: string; decided?: false }) =>
      new IonServers({
        ...{ configFile, dataDir: join(home, "data"), judge: async () => v },
        servers: async () => ({
          specs: [{ name: "notes", transport: "stdio", command: "n", args: [], env: {} }],
          ...{ skipped: [], secrets: [], fresh: {}, refs: [] },
        }),
        local,
        onUnsure: (c) => told.push(c.toolName),
      });
    const slow = make({ verdict: "deny", reason: "ion couldn't decide in time", decided: false });
    await slow.open("turn_1", { url: "https://x.test/mcp", key: "k" }, { http: true });
    expect((await slow.gate("turn_1", call("search"), "x")).reason).toBe("ion couldn't decide");
    const unsure = make({ verdict: "unsure", reason: "can't tell" });
    await unsure.open("turn_1", { url: "https://x.test/mcp", key: "k" }, { http: true });
    await unsure.gate("turn_1", call("search"), "x");
    expect(told).toEqual(["search"]);
  });
});

function githubFixture(verdict: "allow" | "deny") {
  const { configFile, judge } = setup(verdict);
  const tool = { name: "search_repositories", annotations: { readOnlyHint: true } };
  const servers = vi.fn(async () => ({
    specs: [{ name: "github", transport: "http" as const, url: GITHUB_MCP, headers: {} }],
    fresh: {
      github: Object.assign(async () => "fake", {
        builtinGithub: true as const,
        githubLogin: "orchard-demo",
      }),
    },
    secrets: [],
    skipped: [],
    refs: [],
  }));
  const s = new IonServers({ configFile, dataDir: join(configFile, "..", "data"), judge, servers });
  const list = vi.spyOn(client, "askServer").mockResolvedValue({ tools: [tool] });
  return { s, configFile, judge, servers, list, tool };
}

// Dec 17, live DeepSeek: longer counts were refused as file operations before the gateway could judge them.
it.each([
  ["How many repos in elseform-tech? Check GitHub live, just the count.", "user:elseform-tech", "allow"],
  [
    "@GitHub Count repositories in elseform-tech using search_repositories with query org:elseform-tech and perPage 1. Return total_count only or the exact error with private data omitted.",
    "org:elseform-tech",
    "deny",
  ],
] as const)("sends the entire request to the read-only judge for %s", async (request, query, verdict) => {
  const { s, judge, list, tool, configFile } = githubFixture(verdict);
  try {
    await s.open("turn", { url: "https://ion.test/mcp", key: "k", request }, { http: true });
    const input = { query, perPage: 1 };
    const hook = {
      ...call("github_search_repositories", input),
      mcpServer: undefined,
      kind: "other" as const,
    };
    expect(s.accountRead("turn", hook, request)).toBe(true);
    for (const bad of [
      { query: "user:other" },
      { query: query + " private:true" },
      { perPage: 50 },
      { page: 2 },
    ])
      expect(s.accountRead("turn", { ...hook, input: { ...input, ...bad } }, request)).toBe(false);
    const gateway = { ...call(tool.name, input), mcpServer: "github" };
    expect((await s.gate("turn", gateway, request)).decision).toBe(verdict);
    expect(judge).toHaveBeenCalledWith(expect.objectContaining({ text: request, onlyReads: true }));
    const ionUse = setIonUse([], "github", tool, false);
    saveUserConfig(configFile, { ...DEFAULT_CONFIG, tools: { ...DEFAULT_CONFIG.tools, ionUse } });
    expect((await s.gate("turn", gateway, request)).decision).toBe("deny");
    expect(judge).toHaveBeenCalledTimes(1);
    await s.open("collision", { url: "https://ion.test/mcp", key: "k", request }, { http: true }, [
      "github_search",
    ]);
    expect(s.accountRead("collision", hook, request)).toBe(false);
    await s.close("collision");
  } finally {
    list.mockRestore();
    await s.close("turn");
  }
});

// User, Dec 17: a count should stay in the ion, with the tool switch still in force.
it("counts the connected user's repositories only while the built-in read is enabled", async () => {
  const { s, configFile, judge, servers, list, tool } = githubFixture("deny");
  const request = "@GitHub How many GitHub repositories do I own?";
  try {
    await s.open("turn", { url: "https://ion.test/mcp", key: "k", request }, { http: true });
    const c = { ...call(tool.name, { query: "user:orchard-demo" }), mcpServer: "github" };
    expect((await s.gate("turn", c, request)).decision).toBe("allow");
    // Live opencode, Dec 17: the hook labels github_get_me "other" before it reaches the gateway.
    const hook = {
      ...c,
      kind: "other" as const,
      mcpServer: undefined,
      toolName: "github_search_repositories",
    };
    expect(s.accountRead("turn", hook, request)).toBe(true);
    // Dec 17, user: Chief misrouted named GitHub counts to the agent's connector.
    const named = "How many repos in elseform-tech?";
    const lookup = { ...hook, input: { query: "user:elseform-tech" } };
    expect(s.accountRead("turn", lookup, named)).toBe(true);
    // Live opencode, Dec 17: it limits output even when asked for only a count.
    for (const extra of [{ perPage: 1 }, { minimal_output: true }, { perPage: 1, minimal_output: true }])
      expect(s.accountRead("turn", { ...lookup, input: { ...lookup.input, ...extra } }, named)).toBe(true);
    for (const extra of [{ perPage: 100 }, { minimal_output: false }, { perPage: "1" }])
      expect(s.accountRead("turn", { ...lookup, input: { ...lookup.input, ...extra } }, named)).toBe(false);
    expect(s.accountRead("turn", hook, named)).toBe(false);
    expect(s.accountRead("turn", lookup, named + " Don't use tools.")).toBe(false);
    expect(s.accountRead("turn", { ...lookup, input: { ...lookup.input, sort: "stars" } }, named)).toBe(
      false,
    );
    expect(s.accountRead("turn", { ...hook, toolName: "github_push" }, request)).toBe(false);
    expect(s.accountRead("turn", hook, "Discuss only")).toBe(false);
    expect(servers).toHaveBeenCalledWith(expect.objectContaining({ ionRequest: request }));
    const ionUse = setIonUse([], "github", tool, false);
    saveUserConfig(configFile, { ...DEFAULT_CONFIG, tools: { ...DEFAULT_CONFIG.tools, ionUse } });
    expect((await s.gate("turn", c, request)).decision).toBe("deny");
    expect(judge).not.toHaveBeenCalled();
  } finally {
    list.mockRestore();
    await s.close("turn");
  }
});

// Dec 17, user: Codex tried its native GitHub instead of Ion's connection.
it("checks a hosted app read only on a user turn and never substitutes another account", async () => {
  const { configFile, judge } = setup();
  const nativeBlock = vi.fn<() => string | undefined>();
  const s = new IonServers({
    configFile,
    dataDir: join(configFile, "..", "data"),
    judge,
    nativeBlock,
  });
  const req = {
    ...call("mcp__codex_apps__github__list_repositories"),
    kind: "mcp" as const,
    mcpServer: "codex_apps",
  };
  const read = () => s.native("t", req, "List GitHub repositories");
  expect((await read()).decision).toBe("deny");
  await s.open("t", { url: "https://ion.test/mcp", key: "k" }, { http: true });
  expect((await s.native("t", req, null)).decision).toBe("deny");
  expect(
    (await s.native("t", { ...req, toolName: "mcp__codex_apps__github__create_issue" }, "Create an issue"))
      .decision,
  ).toBe("deny");
  expect((await read()).decision).toBe("allow");
  const blocker = "Enable GitHub in Connected Apps.";
  nativeBlock.mockReturnValue(blocker);
  expect(await read()).toEqual({ decision: "deny", reason: blocker });
  expect(judge).toHaveBeenCalledTimes(1);
  expect(judge).toHaveBeenCalledWith(expect.objectContaining({ onlyReads: true }));
  await s.close("t");
  expect((await read()).decision).toBe("deny");
});

// Dec 18, QA: a same-name native server hid Ion's connection even when the adapter turns it off.
it("keeps an installed server only with native isolation", async () => {
  const { s } = setup("allow", [], ["notes"], ["notes"]);
  const ion = { url: "https://ion.test/mcp", key: "k" };
  const adapter = { id: "test", mcpTransports: { http: true }, ownTools: true as const };
  expect(await s.forTurn("unsafe", ion, adapter, false)).toEqual([]);
  const safe = { ...adapter, ownOff: { servers: true, skills: true, plugins: true } };
  expect(await s.forTurn("safe", ion, safe, false)).toHaveLength(1);
  expect(s.own("safe")).toEqual([]);
  await s.close("safe");
  await s.close("unsafe");
});
