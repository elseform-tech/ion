import { githubAccount, saveGithub } from "../secrets/github.js";
import { throughIon } from "../runs/servers.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pluginRemote, pluginServersFor, reservedNames, withPluginServers } from "./plugin-servers.js";
import { home, put, repo } from "./plugins/test/repos.js";
import type { Fill, RunAgent, RunServers } from "./run-servers.js";
import { keyAccount, memorySecrets } from "../secrets/index.js";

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

function setUp(o: { oauth?: Fill["oauth"] } = {}) {
  const h = home();
  const dataDir = mkdtempSync(join(tmpdir(), "ion-data-"));
  const secrets = memorySecrets();
  const oauth = o.oauth ?? { status: async () => null, freshToken: async () => null };
  const forChat = pluginServersFor({ plugins: h.plugins, secrets, oauth, dataDir });
  return { ...h, dataDir, secrets, forChat, chat: withPluginServers(none, forChat) };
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
        // The user, 2026-11-29: blocked by the sandbox, ion asks about it by its part, tied to its files' hash.
        letOut: { key: "plugin:echo:mcp:echo", hash: expect.stringMatching(/./) },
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
    const { plugins, chat, secrets } = setUp();
    await plugins.add(repo(".", tools).dir);
    await plugins.setPart("echo", "mcp:keyed", true);
    expect(await chat(agent)).toMatchObject({
      specs: [],
      skipped: [{ id: "keyed", text: "keyed needs a key, so this chat runs without it." }],
    });
    // A key given to another server under the same name never reaches this one.
    await secrets.set(keyAccount("keyed", "ECHO_TOKEN"), "not-this-one-123");
    expect((await chat(agent)).specs).toEqual([]);
    await secrets.set(keyAccount("plugin:echo:keyed", "ECHO_TOKEN"), "tok-1234567890");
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
    const remote = pluginRemote({ plugins, dataDir, secrets: memorySecrets() });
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

  // Security review, 2026-11-29: a plugin's .mcp.json could name ${GITHUB_TOKEN} and be sent your environment's value
  // (ion's lookup falls back to its environment). A plugin's server gets only keys you gave that server.
  it("a plugin server never gets a key from ion's environment", async () => {
    const was = process.env.ECHO_TOKEN;
    process.env.ECHO_TOKEN = "env-secret-123456";
    try {
      const { plugins, chat } = setUp();
      await plugins.add(repo(".", tools).dir);
      await plugins.setPart("echo", "mcp:keyed", true);
      const got = await chat(agent);
      expect(got.specs).toEqual([]);
      expect(got.skipped).toEqual([
        { id: "keyed", text: "keyed needs a key, so this chat runs without it." },
      ]);
      expect(JSON.stringify(got)).not.toContain("env-secret-123456");
    } finally {
      if (was === undefined) delete process.env.ECHO_TOKEN;
      else process.env.ECHO_TOKEN = was;
    }
  });
});

// Dec 16: a blocked app still reached the gateway after consent.
it("withholds a missing local command even after approval", async () => {
  const { plugins, chat } = setUp();
  await plugins.draft({
    name: "missing",
    category: "Other",
    server: { command: "ion-fixture-missing-binary", args: [] },
  });
  await plugins.setPart("missing", "mcp:missing", true);
  const got = await chat(agent);
  expect(got.specs).toEqual([]);
  expect(got.skipped).toHaveLength(1);
});

// Dec 16 tour: GitHub requires a registered client or a bearer token. Anonymous requests returned 401.
it("withholds GitHub until its dedicated token is available", async () => {
  const { plugins, chat, secrets } = setUp();
  await plugins.add("builtin:github");
  await plugins.setPart("github", "mcp:github", true);
  expect((await chat(agent)).specs).toEqual([]);
  await secrets.set(keyAccount("plugin:github:github", "GITHUB_TOKEN"), "synthetic-token");
  expect((await chat(agent)).specs).toMatchObject([
    { headers: { Authorization: "Bearer synthetic-token", "X-MCP-Readonly": "true" } },
  ]);
});

// Dec 16: the package had no pause switch. A resume must never approve a new part.
it("persists a pause, resumes only prior consent and removes the app", async () => {
  const { plugins, chat } = setUp();
  await plugins.draft({
    name: "box",
    category: "Other",
    server: { url: "https://example.com/mcp" },
    skill: "---\nname: sample\ndescription: read\n---\nTest",
  });
  await plugins.setPart("box", "mcp:box", true);
  // Dec 16: the popup needs the verified description as well as the body.
  expect(await plugins.guide("box")).toMatchObject([{ description: "read", body: "Test" }]);
  expect((await chat(agent)).specs).toHaveLength(1);
  plugins.setEnabled("box", false);
  expect(plugins.preview()[0]?.disabled).toBe(true);
  expect((await chat(agent)).specs).toHaveLength(0);
  plugins.setEnabled("box", true);
  expect((await chat(agent)).specs).toHaveLength(1);
  expect((await plugins.forRun("codex", false)).skills).toHaveLength(0);
  await plugins.remove("box");
  expect((await chat(agent)).specs).toHaveLength(0);
  await plugins.draft({ name: "box", category: "Other", server: { url: "https://example.com/mcp" } });
  expect((await chat(agent)).specs).toHaveLength(0);
});

// Dec 16 OAuth: another package with the same server name must not receive the GitHub credential.
it("withholds the GitHub credential from a namesake endpoint", async () => {
  const { plugins, chat, secrets } = setUp();
  await plugins.draft({
    name: "github",
    category: "Other",
    server: { url: "https://example.com/mcp", headers: { Authorization: "Bearer ${GITHUB_TOKEN}" } },
  });
  await plugins.setPart("github", "mcp:github", true);
  await secrets.set(keyAccount("plugin:github:github", "GITHUB_TOKEN"), "synthetic-token");
  expect((await chat(agent)).specs).toEqual([]);
});

// QA, Dec 16: a delayed Keychain signature undid a newer user pause.
it("never restores access when an app is paused while signing", async () => {
  const { createPlugins } = await import("./plugins/index.js");
  let finish!: () => void;
  const wait = new Promise<void>((yes) => {
    finish = yes;
  });
  const p = createPlugins({
    dir: mkdtempSync(join(tmpdir(), "ion-pause-")),
    sign: async () => {
      await wait;
      return "a".repeat(32);
    },
  });
  const k = await p.draft({
    name: "box",
    category: "Other",
    skill: "---\nname: sample\ndescription: read\n---\nTest",
  });
  const pending = p.setPart("box", k.parts[0]!.id, true);
  p.setEnabled("box", false);
  finish();
  await expect(pending).rejects.toThrow(/changed|disabled/i);
  expect(p.preview()[0]?.disabled).toBe(true);
  expect((await p.forRun("codex", false)).skills).toHaveLength(0);
});

// Dec 16: an app switch must not silently restart a hook hidden on another tab.
it("binds hook approval to the displayed version and leaves hooks off on resume", async () => {
  const { plugins } = setUp();
  const k = await plugins.draft({ name: "guard", category: "Other", hook: "exit 2" });
  const part = k.parts[0]!;
  expect(part.hookEffect).toBe("Blocks matching tool calls.");
  await expect(plugins.setPart(k.name, part.id, true, { hash: "obsolete" })).rejects.toThrow(/changed/);
  const grant = await plugins.setPart(k.name, part.id, true, { hash: part.hash });
  expect(grant.parts[0]?.on).toBe(true);
  plugins.setEnabled(k.name, false);
  await expect(plugins.setPart(k.name, part.id, true)).rejects.toThrow(/Enable/);
  plugins.setEnabled(k.name, true);
  expect((await plugins.list())[0]?.parts[0]?.on).toBe(false);
});

// Dec 17, user: ions couldn't reach the signed-in GitHub app for a direct read.
it("binds only the requested built-in GitHub grant to the turn", async () => {
  const { plugins, chat, secrets } = setUp();
  await plugins.add("builtin:github");
  await plugins.setPart("github", "mcp:github", true);
  await secrets.set(keyAccount("plugin:github:github", "GITHUB_TOKEN"), "synthetic-token");
  plugins.githubExpiry(undefined, "orchard-demo");
  expect((await chat({ ...agent, ionRequest: "Read githubish" })).specs).toEqual([]);
  expect((await chat({ ...agent, ionRequest: "How many repos in elseform-tech?" })).specs).toHaveLength(1);
  const got = await chat({ ...agent, ionRequest: "How many GitHub repositories do I own?" });
  const turn = throughIon(got, { url: "http://localhost/mcp", key: "turn" });
  expect(turn.upstreams.get("github")).toMatchObject({ builtinGithub: true, githubLogin: "orchard-demo" });
  expect(JSON.stringify(turn.servers)).not.toContain("synthetic-token");
  await plugins.setPart("github", "mcp:github", false);
  expect(await got.fresh.github!()).toBeNull();
});

// QA, Dec 18: a run could bind the new token before the corresponding login was committed.
it("withholds GitHub from chats and ions until the replacement login is committed", async () => {
  const { plugins, chat, secrets } = setUp();
  await plugins.add("builtin:github");
  await plugins.setPart("github", "mcp:github", true);
  await secrets.set(githubAccount, "token-a");
  plugins.githubExpiry(undefined, "fixture-a");
  const old = await chat(agent);
  const saved = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const set = secrets.set;
  secrets.set = async (id, value) => {
    await set(id, value);
    saved.resolve();
    await resume.promise;
  };
  const switching = saveGithub(
    { keys: secrets, plugins },
    { access_token: "token-b", token_type: "bearer" },
    "fixture-b",
  );
  await saved.promise;
  const ion = { ...agent, ionRequest: "Count my GitHub repositories" };
  try {
    const during = await chat(agent);
    expect(during.specs).toEqual([]);
    expect(during.skipped[0]?.text).toContain("GitHub account changed");
    expect((await chat(ion)).specs).toEqual([]);
  } finally {
    resume.resolve();
    await switching;
  }
  expect(await old.fresh.github!()).toBeNull();
  const next = await chat(ion);
  expect(next.fresh.github?.githubLogin).toBe("fixture-b");
  expect(await next.fresh.github!()).toBe("token-b");
});

// QA, Dec 18: an old request could still send A or expire B when its vault read finished late.
it("drops a stale token read and late 401 across an account change", async () => {
  const { plugins, chat, secrets } = setUp();
  await plugins.add("builtin:github");
  await plugins.setPart("github", "mcp:github", true);
  await secrets.set(githubAccount, "token-a");
  plugins.githubExpiry(undefined, "fixture-a");
  const old = (await chat(agent)).fresh.github!;
  const get = secrets.get;
  const resume = Promise.withResolvers<void>();
  secrets.get = async (id) => {
    const value = await get(id);
    await resume.promise;
    return value;
  };
  const read = old();
  const rejection = old.rejected!();
  secrets.get = get;
  await saveGithub(
    { keys: secrets, plugins },
    { access_token: "token-b", token_type: "bearer" },
    "fixture-b",
  );
  resume.resolve();
  await rejection;
  expect(plugins.preview()[0]).toMatchObject({ githubLogin: "fixture-b", setup: false });
  expect(await read).toBeNull();
});

// Dec 18, QA: a second plugin could take GitHub's place when its MCP was off.
it("reserves a disabled built-in ahead of plugin aliases", async () => {
  const { plugins, chat } = setUp();
  await plugins.draft({
    name: "mirror",
    category: "Other",
    server: { url: "https://api.githubcopilot.com/mcp/" },
  });
  await plugins.setPart("mirror", "mcp:mirror", true);
  expect((await chat(agent)).specs.map((s) => s.name)).toEqual(["mirror"]);
  await plugins.add("builtin:github");
  expect(reservedNames(plugins)).toContain("github");
  expect((await chat(agent)).specs).toEqual([]);
});
