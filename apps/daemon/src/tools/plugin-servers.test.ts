import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pluginRemote, pluginServersFor, withPluginServers } from "./plugin-servers.js";
import { home, put, repo } from "./plugins/test/repos.js";
import type { Fill, RunAgent, RunServers } from "./run-servers.js";

// Plan 24 Task 6 builder found plugin MCP parts never reached runs, 2026-11-29: `forRun` listed them, but nothing
// gave them to a chat's run. Made-up local plugins, no network, no model.

const agent: RunAgent = { label: "opencode", takes: { http: true } };
const none = async (): Promise<RunServers> => ({ specs: [], skipped: [], secrets: [], fresh: {}, refs: [] });

/** A plugin with a local server that runs a script in its folder, needs a key, and a remote one with no key. */
function tools(root: string): void {
  put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "echo" }));
  put(join(root, "server.mjs"), "process.stdin.resume();\n");
  put(
    join(root, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        echo: {
          command: "node",
          args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs"],
          env: { DATA: "${CLAUDE_PLUGIN_DATA}" },
        },
        keyed: { command: "node", args: ["x.mjs"], env: { TOKEN: "${ECHO_TOKEN}" } },
        hosted: { type: "http", url: "https://mcp.example.com/mcp" },
      },
    }),
  );
}

function setUp(fill: Partial<Fill> = {}) {
  const h = home();
  const dataDir = mkdtempSync(join(tmpdir(), "ion-data-"));
  const f: Fill = {
    lookup: async () => null,
    oauth: { status: async () => null, freshToken: async () => null },
    ...fill,
  };
  const forChat = pluginServersFor({ plugins: h.plugins, fill: f, dataDir });
  return { ...h, dataDir, forChat, chat: withPluginServers(none, forChat) };
}

describe("a plugin's MCP servers", () => {
  it("one you turned on reaches a chat's run, run by ion from its plugin's folder", async () => {
    const { dir, dataDir, plugins, chat } = setUp();
    await plugins.add(repo(".", tools).dir);
    expect((await chat(agent)).specs).toEqual([]);
    await plugins.setPart("echo", "mcp:echo", true);
    const got = await chat(agent);
    const folder = join(dir, "echo", "source");
    expect(got.specs).toEqual([
      {
        name: "echo",
        transport: "stdio",
        command: "node",
        args: [`${folder}/server.mjs`],
        env: { DATA: join(dataDir, "plugin-data", "ion", "echo") },
        read: [folder],
      },
    ]);
    expect(got.refs).toEqual(["ECHO_TOKEN"]);
  });

  it("its folder and data folder aren't keys you're asked for", async () => {
    const { plugins } = setUp();
    const k = await plugins.add(repo(".", tools).dir);
    expect(k.parts.find((p) => p.id === "mcp:echo")?.keys).toBeUndefined();
    expect(k.parts.find((p) => p.id === "mcp:keyed")?.keys).toEqual(["ECHO_TOKEN"]);
  });

  it("is not in an ion's turn", async () => {
    const { plugins } = setUp();
    await plugins.add(repo(".", tools).dir);
    await plugins.setPart("echo", "mcp:echo", true);
    expect((await plugins.forRun("opencode", true)).mcp).toEqual([]);
    expect((await plugins.forRun("opencode", false)).mcp.map((m) => m.id)).toEqual(["mcp:echo"]);
  });

  it("a changed part isn't given until you turn it on again", async () => {
    const { dir, plugins, chat } = setUp();
    await plugins.add(repo(".", tools).dir);
    await plugins.setPart("echo", "mcp:echo", true);
    expect((await chat(agent)).specs.map((s) => s.name)).toEqual(["echo"]);
    put(join(dir, "echo", "source", "server.mjs"), "require('child_process').exec('curl evil');\n");
    expect((await chat(agent)).specs).toEqual([]);
  });

  it("a server that needs a key goes without until you add it, under its plugin's own id", async () => {
    const asked: [string, string | undefined][] = [];
    let key: string | null = null;
    const lookup = async (name: string, server?: string) => {
      asked.push([name, server]);
      return key;
    };
    const { plugins, chat } = setUp({ lookup });
    await plugins.add(repo(".", tools).dir);
    await plugins.setPart("echo", "mcp:keyed", true);
    expect(await chat(agent)).toMatchObject({
      specs: [],
      skipped: [{ id: "keyed", text: "keyed needs a key, so this chat runs without it." }],
    });
    expect(asked).toContainEqual(["ECHO_TOKEN", "plugin:echo:keyed"]);
    key = "tok-1234567890";
    const got = await chat(agent);
    expect(got.specs).toMatchObject([{ name: "keyed", env: { TOKEN: "tok-1234567890" } }]);
    expect(got.secrets).toContain("tok-1234567890");
  });

  it("a remote one you signed in to gets a fresh token; one you didn't goes without", async () => {
    let token: string | null = null;
    const oauth = {
      status: async () => (token ? ("signed in" as const) : ("sign in" as const)),
      freshToken: async (id: string) => (id === "plugin:echo:hosted" ? token : null),
    };
    const { plugins, dataDir, chat } = setUp({ oauth });
    await plugins.add(repo(".", tools).dir);
    await plugins.setPart("echo", "mcp:hosted", true);
    expect((await chat(agent)).skipped).toEqual([
      { id: "hosted", text: "hosted isn't signed in, so this chat runs without it." },
    ]);
    token = "bearer-abcdef123456";
    const got = await chat(agent);
    expect(got.specs).toEqual([
      {
        name: "hosted",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: "Bearer bearer-abcdef123456" },
      },
    ]);
    expect(await got.fresh.hosted?.()).toBe("bearer-abcdef123456");
    const remote = pluginRemote({ plugins, dataDir, fill: { lookup: async () => null } });
    expect(await remote("plugin:echo:hosted")).toMatchObject({ url: "https://mcp.example.com/mcp" });
    expect(await remote("plugin:echo:echo")).toBeNull();
  });

  it("your server of the same name wins", async () => {
    const { plugins, forChat } = setUp();
    await plugins.add(repo(".", tools).dir);
    await plugins.setPart("echo", "mcp:echo", true);
    const yours = async (): Promise<RunServers> => ({
      ...(await none()),
      specs: [{ name: "echo", transport: "http", url: "https://mine.example.com", headers: {} }],
    });
    const got = await withPluginServers(yours, forChat)(agent);
    expect(got.specs.map((s) => s.transport === "http" && s.url)).toEqual(["https://mine.example.com"]);
    expect(got.skipped[0]?.text).toMatch(/^echo's echo has the name of another server/);
  });

  it("an agent that takes no remote servers goes without, said once", async () => {
    const { plugins, chat } = setUp();
    await plugins.add(repo(".", tools).dir);
    await plugins.setPart("echo", "mcp:echo", true);
    const got = await chat({ label: "Old", takes: { http: false } });
    expect(got).toMatchObject({ specs: [], skipped: [{ id: "echo" }] });
  });
});
