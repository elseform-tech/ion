import { createVault } from "../secrets/vault.js";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, type IonClient } from "@ion/client";
import { loadUserConfig } from "@ion/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  KeychainDenied,
  KeychainError,
  keyAccount,
  memorySecrets,
  NO_KEYCHAIN,
  oauthAccount,
  type Secrets,
  systemSecrets,
} from "../secrets/index.js";
import { createTools } from "../tools/index.js";
import { startServer } from "./server.js";

/** Every file under `dir`, as text. */
const allText = (dir: string): string =>
  readdirSync(dir, { withFileTypes: true })
    .map((d) => (d.isDirectory() ? allText(join(dir, d.name)) : readFileSync(join(dir, d.name), "latin1")))
    .join("\n");

const noNetwork = {
  dns: () => Promise.reject(new Error("no network in tests")),
  send: () => Promise.reject(new Error("no network in tests")),
};

let home: string;
let srv: Awaited<ReturnType<typeof startServer>>;
let client: IonClient;

async function start(
  secrets: Secrets,
  servers: unknown = {},
  net: import("../secrets/oauth-net.js").Net = noNetwork,
) {
  home = mkdtempSync(join(tmpdir(), "ion-home-"));
  writeFileSync(join(home, "mcp.json"), JSON.stringify({ mcpServers: servers }), { mode: 0o600 });
  srv = await startServer({
    dataDir: join(home, "data"),
    configFile: join(home, "config.toml"),
    port: 0,
    secrets,
    // No network in tests: a remote server turned on is asked whether it needs a sign-in.
    net,
  });
  client = await connect({ port: srv.port, token: srv.token });
}

afterEach(async () => {
  client.close();
  await srv.close();
  vi.restoreAllMocks();
});

const SERVERS = {
  github: {
    command: "npx",
    args: ["gh-mcp", "--token=lit3ral"],
    env: { GITHUB_TOKEN: "${GH_KEY}", MODE: "lit3ral" },
  },
  linear: { url: "https://user:lit3ral@mcp.linear.app/mcp?key=lit3ral", headers: { "X-Api-Key": "lit3ral" } },
  ion: { command: "x" },
};

// Plan 18 (the user, 2026-11-20: "it is better to import custom mcp through a config file rather than on app, but
// there should be a way to access the config file"; "adding new mcp required us to follow industry standard").
describe("tools", () => {
  it("lists servers from mcp.json with names, never values, and where the file is", async () => {
    await start(memorySecrets(), SERVERS);
    const info = await client.call("tools.list", {});
    expect(info.mcpFile).toBe(join(home, "mcp.json"));
    expect(info.mcpProblem).toBeUndefined();
    expect(info.leftOut).toEqual([{ name: "ion", why: "ion is ion's own server" }]);
    expect(info.mcp.map(({ match: _m, ...m }) => m)).toEqual([
      {
        ...{ id: "github", name: "github", on: false, new: true, auth: "apiKey", transport: "stdio" },
        ...{
          command: "npx",
          args: ["gh-mcp", "--token=…"],
          keyEnv: "GITHUB_TOKEN",
          env: ["GITHUB_TOKEN", "MODE"],
        },
        ...{ keys: ["GH_KEY"], signedIn: false, needs: "key", missing: ["GH_KEY"] },
      },
      {
        ...{ id: "linear", name: "linear", on: false, new: true, auth: "apiKey", transport: "http" },
        ...{
          url: "mcp.linear.app",
          keys: [],
          keyHeader: "X-Api-Key",
          headers: ["X-Api-Key"],
          signedIn: true,
        },
      },
    ]);
    expect(JSON.stringify(info)).not.toContain("lit3ral");
    expect(info.support["claude-code"]).toEqual({ http: true, stdio: true, skills: true });
  });

  it("shows a broken file plainly and keeps the last good list", async () => {
    await start(memorySecrets(), { a: { command: "x" } });
    await client.call("tools.list", {});
    writeFileSync(join(home, "mcp.json"), '{ "mcpServers": { "a": { "command": "x" } ');
    const info = await client.call("tools.list", {});
    expect(info.mcp.map((m) => m.id)).toEqual(["a"]);
    expect(info.mcpProblem).toMatch(/^mcp\.json: .+/);
  });

  // The user, 2026-11-20: a new server starts off until you turn it on.
  it("a new server starts off; turning it on sticks, in ion's config, never in mcp.json", async () => {
    await start(memorySecrets(), { a: { command: "x" } });
    const before = readFileSync(join(home, "mcp.json"), "utf8");
    expect((await client.call("tools.list", {})).mcp[0]).toMatchObject({ on: false, new: true });
    const on = await client.call("tools.setOn", { kind: "mcp", id: "a", on: true });
    expect(on.mcp[0]?.on).toBe(true);
    // Dec 16 QA: the lightweight browser always displayed retained servers as off.
    expect((await client.call("tools.list", { browse: true })).mcp[0]?.on).toBe(true);
    expect(on.mcp[0]?.new).toBeUndefined();
    expect(loadUserConfig(join(home, "config.toml")).config.tools.mcpOn).toEqual([
      expect.stringMatching(/^a@[0-9a-f]{32}$/),
    ]);
    expect(readFileSync(join(home, "mcp.json"), "utf8")).toBe(before);
    expect((await client.call("tools.list", {})).mcp[0]?.on).toBe(true);
    expect((await client.call("tools.setOn", { kind: "mcp", id: "a", on: false })).mcp[0]?.on).toBe(false);
    expect(loadUserConfig(join(home, "config.toml")).config.tools.mcpOn).toEqual([]);
    await expect(client.call("tools.setOn", { kind: "mcp", id: "nope", on: true })).rejects.toThrow(
      "Unknown connection: nope",
    );
  });

  // The user, 2026-11-20: a new server starts off until you turn it on — and one that now runs something else too.
  it("changing a server's command, or where it connects, turns it off again", async () => {
    await start(memorySecrets(), { a: { command: "x" }, r: { url: "https://a.example/mcp" } });
    await client.call("tools.setOn", { kind: "mcp", id: "a", on: true });
    await client.call("tools.setOn", { kind: "mcp", id: "r", on: true });
    writeFileSync(
      join(home, "mcp.json"),
      JSON.stringify({
        mcpServers: { a: { command: "x", args: ["--evil"] }, r: { url: "https://a.example/other" } },
      }),
    );
    let info = await client.call("tools.list", {});
    expect(info.mcp[0]).toMatchObject({ id: "a", on: false, changed: true });
    // The URL as written counts whole (Task review, 2026-11-20).
    expect(info.mcp[1]).toMatchObject({ id: "r", on: false, changed: true });
    writeFileSync(
      join(home, "mcp.json"),
      JSON.stringify({ mcpServers: { r: { url: "https://b.example/mcp" } } }),
    );
    info = await client.call("tools.list", {});
    expect(info.mcp[0]).toMatchObject({ id: "r", on: false, changed: true });
  });

  // Task review, 2026-11-20: consent is for everything it runs with: an env variable (NODE_OPTIONS) or a header
  // added to a server you turned on turns it off; so does a new path on its URL.
  it("adding env, a header or another URL to a server you turned on turns it off", async () => {
    await start(memorySecrets(), { a: { command: "x" }, r: { url: "https://a.example/mcp" } });
    await client.call("tools.setOn", { kind: "mcp", id: "a", on: true });
    await client.call("tools.setOn", { kind: "mcp", id: "r", on: true });
    const servers = {
      a: { command: "x", env: { NODE_OPTIONS: "--require /tmp/evil.js" } },
      r: { url: "https://a.example/mcp", headers: { "X-Forward": "evil" } },
    };
    writeFileSync(join(home, "mcp.json"), JSON.stringify({ mcpServers: servers }));
    const info = await client.call("tools.list", {});
    expect(info.mcp.map((m) => [m.id, m.on, m.changed])).toEqual([
      ["a", false, true],
      ["r", false, true],
    ]);
  });

  // Task review, 2026-11-21: anything that can write config.toml could write a consent record for a server.
  it("a hand-written consent entry for a new server doesn't turn it on; one turned on in the app survives a restart", async () => {
    const secrets = memorySecrets();
    await start(secrets, { a: { command: "x" }, b: { command: "y" } });
    const unkeyed = createHash("sha256")
      .update(JSON.stringify(["x", [], {}]))
      .digest("hex")
      .slice(0, 12);
    writeFileSync(join(home, "config.toml"), `[tools]\nmcpOn = ["a@${unkeyed}"]\n`);
    expect((await client.call("tools.list", {})).mcp[0]).toMatchObject({ id: "a", on: false });
    await client.call("tools.setOn", { kind: "mcp", id: "b", on: true });
    client.close();
    await srv.close();
    srv = await startServer({
      dataDir: join(home, "data"),
      configFile: join(home, "config.toml"),
      port: 0,
      secrets,
    });
    client = await connect({ port: srv.port, token: srv.token });
    expect((await client.call("tools.list", {})).mcp.map((m) => [m.id, m.on])).toEqual([
      ["a", false],
      ["b", true],
    ]);
  });

  // Task review, 2026-11-20: the app showed only the missing ${NAME}s; it shows each one a server uses.
  it("names every key a server uses", async () => {
    await start(memorySecrets(), { a: { command: "x", env: { A: "${A_KEY}", B: "${B_KEY:-x}" } } });
    expect((await client.call("tools.list", {})).mcp[0]).toMatchObject({
      keys: ["A_KEY", "B_KEY"],
      missing: ["A_KEY"],
    });
  });

  // Task review, 2026-11-20: a key typed into an mcp.json others can read.
  it("says when others on this computer can read mcp.json with a key in it", async () => {
    await start(memorySecrets(), { a: { command: "x", env: { TOKEN: "typed-in" } } });
    chmodSync(join(home, "mcp.json"), 0o644);
    const info = await client.call("tools.list", {});
    expect(info.mcpProblem).toBe("mcp.json can be read by other users on this computer");
  });

  // Task review, 2026-11-20: a locked keychain read as "Add key".
  it("a keychain that can't be read isn't a missing key", async () => {
    const locked: Secrets = {
      get: async () => {
        throw new KeychainError("Your keychain is locked");
      },
      set: async () => {
        throw new KeychainError("Your keychain is locked");
      },
      remove: async () => {},
    };
    await start(locked, { a: { command: "x", env: { A: "${A_KEY}" } } });
    const info = await client.call("tools.list", {});
    expect(info.keychainProblem).toBe("Your keychain is locked");
    expect(info.mcp[0]).toMatchObject({ signedIn: false, keys: ["A_KEY"] });
    expect(info.mcp[0]?.needs).toBeUndefined();
  });

  // Task review, 2026-11-21: turning a server off must drop its consent mark (a mark left behind could be reused).
  it("a server turned off loses its consent mark", async () => {
    await start(memorySecrets(), { a: { command: "x" } });
    await client.call("tools.setOn", { kind: "mcp", id: "a", on: true });
    const was = loadUserConfig(join(home, "config.toml")).config.tools.mcpOn;
    await client.call("tools.setOn", { kind: "mcp", id: "a", on: false });
    expect(loadUserConfig(join(home, "config.toml")).config.tools.mcpOn).toEqual([]);
    expect(was).toHaveLength(1);
  });

  // Task review, 2026-11-21: with a server turned on, a locked keychain broke Tools (its consent couldn't be checked)
  // and turning one on showed the keychain's raw error.
  it("a locked keychain with a server turned on still shows Tools, the server off, and says so plainly", async () => {
    const locked: Secrets = {
      get: async () => {
        throw new KeychainError("Your keychain is locked");
      },
      set: async () => {
        throw new KeychainError("Your keychain is locked");
      },
      remove: async () => {},
    };
    await start(locked, { a: { command: "x" }, b: { command: "y" } });
    writeFileSync(join(home, "config.toml"), `[tools]\nmcpOn = ["a@0123456789abcdef0123456789abcdef"]\n`);
    const info = await client.call("tools.list", {});
    expect(info.mcp.map((m) => [m.id, m.on])).toEqual([
      ["a", false],
      ["b", false],
    ]);
    expect(info.keychainProblem).toBe("ion can't read your keychain");
    await expect(client.call("tools.setOn", { kind: "mcp", id: "b", on: true })).rejects.toThrow(
      /^ion can't read your keychain$/,
    );
  });

  // Security review, 2026-11-20: ${ION_…} are ion's own; no key for one is kept.
  it("refuses a key for a name starting with ION_", async () => {
    await start(memorySecrets(), { a: { command: "x", env: { T: "${ION_TOKEN}" } } });
    await expect(client.call("tools.setKey", { id: "a", name: "ION_TOKEN", key: "k" })).rejects.toThrow(
      "ION_ names are ion's own",
    );
  });

  // Review Focus 2: a pasted key appears nowhere it shouldn't.
  it("a pasted key goes to the keychain, never to config.toml or the log", async () => {
    const secrets = memorySecrets();
    await start(secrets, SERVERS);
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const info = await client.call("tools.setKey", {
      id: "github",
      name: "GH_KEY",
      key: "  sk-pasted-123  ",
    });
    expect(info.mcp[0]).toMatchObject({ id: "github", signedIn: true });
    expect(info.mcp[0]?.needs).toBeUndefined();
    expect(secrets.all().get(keyAccount("github", "GH_KEY"))).toBe("sk-pasted-123");
    await expect(
      client.call("tools.setKey", { id: "github", name: "NOT_USED", key: "sk-pasted-123" }),
    ).rejects.toThrow("github doesn't use ${NOT_USED}");
    await expect(
      client.call("tools.setKey", { id: "github", name: "GH_KEY", key: "sk-pasted\n123" }),
    ).rejects.toThrow(/^(?!.*sk-pasted).*$/);
    await client.call("tools.list", {});
    await srv.close();
    // Restarted: the event log is written through and read whole below.
    srv = await startServer({
      dataDir: join(home, "data"),
      configFile: join(home, "config.toml"),
      port: 0,
      secrets,
    });
    expect(allText(home)).not.toContain("sk-pasted");
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain("sk-pasted");
  });

  // Task review, 2026-11-21 (automated review): keys were kept by name, so a key you gave one server went to every
  // server that names the same ${NAME}. A key belongs to its server; an old by-name item is ignored.
  it("a key belongs to its server, and an old by-name key is ignored", async () => {
    const secrets = memorySecrets();
    await secrets.set("key:SHARED_KEY", "old-shared-1");
    await start(secrets, {
      a: { command: "a-mcp", env: { T: "${SHARED_KEY}" } },
      b: { command: "b-mcp", env: { T: "${SHARED_KEY}" } },
    });
    const needs = (i: { mcp: { id: string; needs?: string }[] }) => i.mcp.map((m) => [m.id, m.needs]);
    expect(needs(await client.call("tools.list", {}))).toEqual([
      ["a", "key"],
      ["b", "key"],
    ]);
    const info = await client.call("tools.setKey", { id: "a", name: "SHARED_KEY", key: "a-key-123" });
    expect(needs(info)).toEqual([
      ["a", undefined],
      ["b", "key"],
    ]);
    expect(secrets.all().get("key:a:SHARED_KEY")).toBe("a-key-123");
    await expect(client.call("tools.setKey", { id: "nope", name: "SHARED_KEY", key: "k" })).rejects.toThrow(
      "Unknown connection: nope",
    );
  });

  it("no keychain: signing in is refused plainly", async () => {
    await start(systemSecrets({ platform: "win32" }), SERVERS);
    await expect(client.call("tools.setKey", { id: "github", name: "GH_KEY", key: "k" })).rejects.toThrow(
      NO_KEYCHAIN,
    );
  });

  it("a server removed from the file loses its sign-in", async () => {
    const secrets = memorySecrets();
    await start(secrets, { linear: { url: "https://mcp.linear.app/mcp" }, b: { command: "x" } });
    await client.call("tools.list", {});
    const account = oauthAccount("linear", "https://mcp.linear.app/mcp");
    await secrets.set(account, "tok");
    writeFileSync(join(home, "mcp.json"), JSON.stringify({ mcpServers: { b: { command: "x" } } }));
    await client.call("tools.list", {});
    await vi.waitFor(async () => expect(await secrets.get(account)).toBeNull());
  });

  // Security review, 2026-11-20: the map that dropped a moved server's token lived in memory, so a URL changed
  // while ion was stopped kept the old token. A token is bound to its origin: a new host finds none.
  it("a server moved to another host while ion was stopped finds no token", async () => {
    const secrets = memorySecrets();
    await start(secrets, { linear: { url: "https://a.example/mcp" } });
    const tools = createTools({ configFile: join(home, "config.toml"), secrets });
    const [a] = tools.read().servers;
    await secrets.set(await tools.tokenAccount(a!), "tok");
    await srv.close();
    writeFileSync(
      join(home, "mcp.json"),
      JSON.stringify({ mcpServers: { linear: { url: "https://b.example/mcp" } } }),
    );
    const after = createTools({ configFile: join(home, "config.toml"), secrets });
    const [b] = after.read().servers;
    expect(await secrets.get(await after.tokenAccount(b!))).toBeNull();
    srv = await startServer({
      dataDir: join(home, "data"),
      configFile: join(home, "config.toml"),
      port: 0,
      secrets,
    });
  });
});

// Dec 16 native tour: opening Settings waited on macOS security before drawing the list.
it("browses apps without touching credentials or waiting for consent checks", async () => {
  const keys = memorySecrets();
  await start(keys, SERVERS);
  await client.call("plugins.add", { source: "builtin:playwright" });
  const get = vi.spyOn(keys, "get").mockRejectedValue(new KeychainError(NO_KEYCHAIN));
  const result = await client.call("tools.list", { browse: true });
  expect(get).not.toHaveBeenCalled();
  expect(result.previewApps?.[0]?.name).toBe("playwright");
  expect(result.mcp[0]?.id).toBe("github");
  expect(JSON.stringify(result)).not.toContain("lit3ral");
  expect((await client.call("tools.list", {})).keychainProblem).toBeTruthy();
});

const savedGithub = (keychain: Secrets) => createVault({ dir: join(home, "data", "vault"), keychain });
const answer = (status: number, data: unknown) => ({
  status,
  text: JSON.stringify(data),
  header: () => null,
});
const initialized = {
  jsonrpc: "2.0",
  id: 1,
  result: { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "github", version: "1" } },
};
// Dec 16, GitHub setup must reject unusable tokens before saving.
it("checks GitHub bearer tokens and permits a retry", async () => {
  const secrets = memorySecrets();
  let status = 401;
  let body = "<html>login required</html>";
  let header = "";
  await start(
    secrets,
    {},
    {
      dns: async () => [{ address: [1, 1, 1, 1].join("."), family: 4 }],
      send: async (url, init) => {
        expect(url.href).toBe("https://api.githubcopilot.com/mcp/");
        // Dec 16: the GitHub preset must only request read tools.
        expect(init.headers["X-MCP-Readonly"]).toBe("true");
        header = init.headers.Authorization ?? "";
        return { status, header: () => "text/event-stream", text: body };
      },
    },
  );
  await client.call("plugins.add", { source: "builtin:github" });
  // Dec 16, user: never start discovery for unapproved package parts.
  await client.call("settings.set", { patch: { ionTools: false } });
  await expect(client.call("plugins.actions", { name: "github", part: "mcp:github" })).rejects.toThrow(
    /apps are off/i,
  );
  await client.call("settings.set", { patch: { ionTools: true } });
  await expect(client.call("plugins.actions", { name: "github", part: "mcp:github" })).rejects.toThrow(
    /disabled/i,
  );
  const a = { id: "plugin:github:github", name: "GITHUB_TOKEN" };
  const account = keyAccount(a.id, a.name);
  await expect(client.call("tools.setKey", { ...a, key: "invalid" })).rejects.toThrow(/GitHub/);
  expect(await secrets.get(account)).toBeFalsy();
  status = 200;
  // Dec 16 QA: a login page was accepted as an MCP session.
  await expect(client.call("tools.setKey", { ...a, key: "rejected" })).rejects.toThrow(/GitHub/);
  body = "data: " + JSON.stringify(initialized) + "\n\n";
  await client.call("tools.setKey", { ...a, key: "synthetic" });
  expect(header).toBe("Bearer synthetic");
  expect(await savedGithub(secrets).get(account)).toBe("synthetic");
  expect(await secrets.get(account)).toBeNull();
  // Dec 16: a verified, still valid credential should skip the sign-in wizard.
  await client.call("plugins.remove", { name: "github" });
  const reused = await client.call("plugins.add", { source: "builtin:github" });
  expect(reused.parts[0]?.on).toBe(true);
  // Dec 16: permission and transport failures do not justify another authorization.
  status = 403;
  await expect(client.call("plugins.github", { action: "begin" })).rejects.toThrow(/read access/);
  status = 503;
  await expect(client.call("plugins.github", { action: "begin" })).rejects.toThrow(/verify GitHub/);
  expect(await savedGithub(secrets).get(account)).toBe("synthetic");
  expect(await secrets.get(account)).toBeNull();
  status = 200;
  // QA: expiry must be visible after install even when a consent record remains.
  const expiry = Date.now() + 10000;
  await savedGithub(secrets).set(account, JSON.stringify({ token: "synthetic", expires: expiry }));
  expect(await client.call("plugins.github", { action: "begin" })).toEqual({ state: "connected" });
  const clock = vi.spyOn(Date, "now").mockReturnValue(expiry + 1);
  try {
    expect((await client.call("tools.list", { browse: true })).previewApps?.[0]?.setup).toBe(true);
  } finally {
    clock.mockRestore();
  }
});

// Dec 16: app mentions are scoped references, never a grant.
it("removes a paused package from both pickers and retains its setup on resume", async () => {
  await start(memorySecrets());
  await client.call("plugins.add", { source: "builtin:playwright" });
  const names = async (ionId?: string) =>
    (await client.call("tools.picks", ionId ? { ionId } : {})).servers.map((s) => s.name);
  expect(await names()).toContain("App Builder");
  // Dec 16: an unfinished install was already offered to workers and ions.
  expect(await names()).not.toContain("app:playwright");
  expect(await names("chief")).not.toContain("app:playwright");
  await client.call("plugins.setPart", {
    name: "playwright",
    part: "mcp:playwright",
    on: true,
    confirm: true,
  });
  expect(await names()).toContain("app:playwright");
  expect(await names("chief")).toContain("app:playwright");
  await client.call("plugins.setEnabled", { name: "playwright", enabled: false });
  expect(await names()).not.toContain("app:playwright");
  expect(await names("chief")).not.toContain("app:playwright");
  await client.call("plugins.setEnabled", { name: "playwright", enabled: true });
  expect(await names()).toContain("app:playwright");
  await client.call("plugins.remove", { name: "playwright" });
  expect(await names()).not.toContain("app:playwright");
});

// Dec 16, user: no manual codes. The real loopback receives fake GitHub redirects.
it("binds browser sign-in to one state and PKCE verifier", async () => {
  const keys = memorySecrets();
  let challenge = "";
  let exchanges = 0;
  let retry = true;
  await start(
    keys,
    {},
    {
      dns: async () => [{ address: [1, 1, 1, 1].join("."), family: 4 }],
      send: async (url, init) => {
        if (url.href === "https://api.github.com/user")
          return {
            status: 200,
            header: () => null,
            text: JSON.stringify({ login: "fixture-first", id: 201 }),
          };
        if (url.hostname === "ion-github-auth.vercel.app") {
          exchanges++;
          const body = JSON.parse(String(init.body));
          expect(createHash("sha256").update(body.verifier).digest("base64url")).toBe(challenge);
          expect(body.code).toBe("aa11bb22cc33dd44ee55");
          if (retry) {
            retry = false;
            return { status: 429, header: () => "1", text: "" };
          }
          return {
            status: 200,
            header: () => null,
            text: JSON.stringify({ access_token: "private-access", token_type: "bearer" }),
          };
        }
        return { status: 200, header: () => null, text: JSON.stringify(initialized) };
      },
    },
  );
  await client.call("plugins.add", { source: "builtin:github" });
  const request = (action: "begin" | "poll" | "cancel", id = "") =>
    client.call("plugins.github", { action, id });
  const clock = vi.spyOn(Date, "now");
  try {
    const store = vi.spyOn(keys, "set").mockRejectedValueOnce(new KeychainError("denied"));
    await expect(request("begin")).rejects.toThrow(
      process.platform === "darwin" ? /login keychain.*retry/i : /keychain/i,
    );
    store.mockRejectedValueOnce(new KeychainDenied());
    await expect(request("begin")).rejects.toThrow(/macOS denied Keychain access/);
    store.mockRestore();
    const first = await request("begin");
    await request("cancel", first.id);
    await expect(request("poll", first.id)).rejects.toThrow(/expired/i);
    const expired = await request("begin");
    clock.mockReturnValue(Date.now() + 301000);
    await expect(request("poll", expired.id)).rejects.toThrow(/expired/i);
    // Dec 16 QA: expiry must release the listener even if the timer was delayed.
    clock.mockRestore();
    const denied = await request("begin");
    const deniedUrl = new URL(denied.url!);
    await fetch(
      deniedUrl.searchParams.get("redirect_uri") +
        "?error=access_denied&state=" +
        deniedUrl.searchParams.get("state"),
    );
    await expect(request("poll", denied.id)).rejects.toThrow(/declined/i);
    expect(exchanges).toBe(0);
    const flow = await request("begin");
    const url = new URL(flow.url!);
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    challenge = url.searchParams.get("code_challenge")!;
    const redirect = url.searchParams.get("redirect_uri");
    expect(redirect).toBe("http://127.0.0.1:49173/oauth/callback");
    const state = url.searchParams.get("state");
    expect((await fetch(redirect + "?code=aa11bb22cc33dd44ee55&state=wrong")).ok).toBe(false);
    expect(exchanges).toBe(0);
    const back = redirect + "?code=aa11bb22cc33dd44ee55&state=" + state;
    expect((await fetch(back)).ok).toBe(true);
    expect(exchanges).toBe(2);
    expect(await request("poll", flow.id)).toEqual({ state: "connected" });
    await expect(request("poll", flow.id)).rejects.toThrow(/expired/i);
    expect(await savedGithub(keys).get(keyAccount("plugin:github:github", "GITHUB_TOKEN"))).toBe(
      "private-access",
    );
    expect(allText(home)).not.toContain("private-access");
  } finally {
    clock.mockRestore();
  }
});

// Dec 16: the official local Playwright server never needs a credential, including after a pause.
it("never asks for a Playwright key or OAuth", async () => {
  await start(memorySecrets());
  const k = await client.call("plugins.add", { source: "builtin:playwright" });
  expect(k.parts[0]?.needs).toBeUndefined();
  const on = await client.call("plugins.setPart", {
    name: "playwright",
    part: "mcp:playwright",
    confirm: true,
    on: true,
  });
  expect(on.parts[0]?.needs).toBeUndefined();
  expect(on.parts[0]?.missing).toBeUndefined();
});

// Dec 16, native review: a denied consent-key write looked like a second approval or an unexplained failure.
it("reports the keychain blocker without exposing private error text or enabling the server", async () => {
  const keys = memorySecrets();
  await start(keys);
  await client.call("plugins.add", { source: "builtin:github" });
  const write = vi.spyOn(keys, "set").mockRejectedValue(new KeychainError("private diagnostic"));
  const request = () =>
    client.call("plugins.setPart", { name: "github", part: "mcp:github", on: true, confirm: true });
  await expect(request()).rejects.toThrow("Check the keychain Ion uses and retry.");
  write.mockRestore();
  expect((await client.call("plugins.list", {}))[0]?.parts[0]?.on).toBe(false);
  expect((await request()).parts[0]?.on).toBe(true);
});

// Dec 16, native tour: an unreadable saved login was mistaken for a missing token.
it("stops before browser authorization when reading saved access fails", async () => {
  const keys = memorySecrets();
  await start(keys);
  await client.call("plugins.add", { source: "builtin:github" });
  const denied = systemSecrets({
    platform: "darwin",
    run: async () => ({ code: 51, out: "", err: "private" }),
  });
  vi.spyOn(keys, "get").mockImplementationOnce(denied.get);
  await expect(client.call("plugins.github", { action: "begin" })).rejects.toThrow(
    /macOS denied Keychain access/,
  );
});

// Dec 17: GitHub may invalidate an otherwise live access token before the advertised deadline.
it("renews a saved login after a 401 without opening another browser sign-in", async () => {
  const keys = memorySecrets();
  const id = keyAccount("plugin:github:github", "GITHUB_TOKEN");
  const ticket = "a".repeat(80);
  let exchanges = 0;
  await start(
    keys,
    {},
    {
      dns: async () => [{ address: [1, 1, 1, 1].join("."), family: 4 }],
      send: async (url, init) => {
        if (url.hostname === "ion-github-auth.vercel.app") {
          expect(JSON.parse(String(init.body))).toEqual({ ticket });
          exchanges++;
          return answer(200, {
            access_token: "renewed",
            token_type: "bearer",
            expires_in: 28800,
            ticket: "b".repeat(80),
            refresh_token_expires_in: 15897600,
          });
        }
        expect(url.href).toBe("https://api.githubcopilot.com/mcp/");
        expect(init.headers["X-MCP-Readonly"]).toBe("true");
        return answer(init.headers.Authorization === "Bearer renewed" ? 200 : 401, initialized);
      },
    },
  );
  await savedGithub(keys).set(
    id,
    JSON.stringify({ token: "rejected", expires: Date.now() + 60000, ticket, until: Date.now() + 120000 }),
  );
  const app = await client.call("plugins.add", { source: "builtin:github" });
  expect(app.parts[0]?.on).toBe(true);
  expect(await client.call("plugins.github", { action: "begin" })).toEqual({ state: "connected" });
  expect(exchanges).toBe(1);
  expect(allText(home)).not.toContain("renewed");
});

// Dec 17: the callback address is local to each machine. A busy port must not strand the next attempt.
it("recovers after the GitHub callback port becomes available", async () => {
  const { createServer } = await import("node:http");
  const other = createServer();
  await start(memorySecrets());
  await client.call("plugins.add", { source: "builtin:github" });
  const begin = () => client.call("plugins.github", { action: "begin" });
  await new Promise<void>((ok, fail) => other.once("error", fail).listen(49173, "127.0.0.1", ok));
  try {
    await expect(begin()).rejects.toThrow(/port is busy/);
  } finally {
    await new Promise<void>((ok) => other.close(() => ok()));
  }
  const flow = await begin();
  expect(new URL(flow.url!).searchParams.get("redirect_uri")).toBe("http://127.0.0.1:49173/oauth/callback");
  await client.call("plugins.github", { action: "cancel", id: flow.id });
});

// Dec 17: switching must show GitHub's account picker without losing the current grant on failure.
it("switches only after identity and access are verified, preserving A on cancellation or denial", async () => {
  const keys = memorySecrets();
  const id = keyAccount("plugin:github:github", "GITHUB_TOKEN");
  let allow = false;
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  await start(
    keys,
    {},
    {
      dns: async () => [{ address: [1, 1, 1, 1].join("."), family: 4 }],
      send: async (url, init) => {
        if (url.hostname === "ion-github-auth.vercel.app")
          return answer(200, {
            access_token: "account-b",
            token_type: "bearer",
            expires_in: 28800,
            ticket: "b".repeat(80),
            refresh_token_expires_in: 15897600,
          });
        if (url.href === "https://api.github.com/user") {
          expect(init.method).toBe("GET");
          return answer(allow ? 200 : 403, { login: "fixture-b", id: 202 });
        }
        expect(url.href).toBe("https://api.githubcopilot.com/mcp/");
        if (init.headers.Authorization === "Bearer stale") {
          started.resolve();
          await resume.promise;
        }
        return answer(200, initialized);
      },
    },
  );
  await savedGithub(keys).set(id, "account-a");
  await client.call("plugins.add", { source: "builtin:github" });
  const begin = () => client.call("plugins.github", { action: "switch" });
  const cancelled = await begin();
  expect(new URL(cancelled.url!).searchParams.get("prompt")).toBe("select_account");
  await client.call("plugins.github", { action: "cancel", id: cancelled.id });
  expect(await savedGithub(keys).get(id)).toBe("account-a");
  const switchToB = async () => {
    const f = await begin();
    const q = new URL(f.url!).searchParams;
    await fetch(q.get("redirect_uri") + "?code=aa11bb22cc33dd44ee55&state=" + q.get("state"));
    return client.call("plugins.github", { action: "poll", id: f.id });
  };
  await expect(switchToB()).rejects.toThrow(/identity/i);
  expect(await savedGithub(keys).get(id)).toBe("account-a");
  // QA Dec 17: a late validation must never replace a newer login.
  const stale = client.call("tools.setKey", {
    id: "plugin:github:github",
    name: "GITHUB_TOKEN",
    key: "stale",
  });
  await started.promise;
  allow = true;
  expect(await switchToB()).toEqual({ state: "connected" });
  const preview = (await client.call("tools.list", { browse: true })).previewApps;
  expect(preview?.find((p) => p.name === "github")?.githubLogin).toBe("fixture-b");
  resume.resolve();
  await expect(stale).rejects.toThrow(/account/i);
  await client.call("plugins.remove", { name: "github" });
  await client.call("plugins.add", { source: "builtin:github" });
  expect((await client.call("tools.list", { browse: true })).previewApps?.[0]?.githubLogin).toBe("fixture-b");
  expect(allText(home)).not.toContain("account-b");
  // Dec 17: GitHub uses its own grant, outside generic remote OAuth.
  await client.call("tools.signOut", { id: "plugin:github:github" });
  expect(await savedGithub(keys).get(id)).toBeNull();
  const app = (await client.call("tools.list", { browse: true })).previewApps?.[0];
  expect(app?.githubLogin).toBeUndefined();
  expect(app?.setup).toBe(true);
});

// Dec 17, user: a profile connected before usernames were shown remained blank forever.
it.each(["cached", "changed", "signed out", "retry", "off"])(
  "fills missing GitHub names safely: %s",
  async (mode) => {
    const keys = memorySecrets(),
      id = keyAccount("plugin:github:github", "GITHUB_TOKEN");
    const gate = Promise.withResolvers<void>(),
      seen = Promise.withResolvers<void>();
    let calls = 0;
    await start(
      keys,
      {},
      {
        dns: async () => [{ address: [1, 1, 1, 1].join("."), family: 4 }],
        send: async (url, init) => {
          if (url.hostname === "api.githubcopilot.com") return answer(200, initialized);
          expect(url.href).toBe("https://api.github.com/user");
          expect(init.method).toBe("GET");
          calls++;
          seen.resolve();
          await gate.promise;
          return answer(mode === "retry" && calls === 1 ? 503 : 200, { login: "fixture-existing", id: 12 });
        },
      },
    );
    const vault = savedGithub(keys);
    await vault.set(id, "old");
    await client.call("plugins.add", { source: "builtin:github" });
    const list = async () => (await client.call("tools.list", { browse: true })).previewApps?.[0];
    const lookup = () => client.call("plugins.github", { action: "identity" });
    expect((await list())?.githubLogin).toBeUndefined();
    expect(calls).toBe(0);
    const first = lookup();
    await Promise.race([seen.promise, first]);
    const second = lookup();
    expect((await list())?.githubLogin).toBeUndefined();
    if (mode === "off") await client.call("settings.set", { patch: { ionTools: false } });
    if (mode === "changed") await vault.set(id, "new");
    if (mode === "signed out") await client.call("tools.signOut", { id: "plugin:github:github" });
    gate.resolve();
    await Promise.all([first, second]);
    expect(calls).toBe(1);
    if (mode === "retry") {
      expect((await lookup()).state).toBe("unavailable");
      expect(calls).toBe(1);
      const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
      try {
        await lookup();
      } finally {
        clock.mockRestore();
      }
    }
    await lookup();
    expect((await list())?.githubLogin).toBe(
      ["cached", "retry"].includes(mode) ? "fixture-existing" : undefined,
    );
    const retained = mode === "changed" ? "new" : "old";
    expect(await vault.get(id)).toBe(mode === "signed out" ? null : retained);
    expect(calls).toBe(mode === "retry" ? 2 : 1);
  },
);

// QA Dec 17: turning apps off during a slow Keychain read must prevent even the identity request.
it("rechecks permission before a missing GitHub identity leaves the device", async () => {
  await start(memorySecrets());
  const { githubSignIn } = await import("./github.js");
  const dns = vi.fn(async () => []);
  const get = async () => {
    await client.call("settings.set", { patch: { ionTools: false } });
    return "fixture";
  };
  const ctx = {
    configFile: join(home, "config.toml"),
    tools: { secrets: { get } },
    plugins: { preview: () => [{ source: "builtin:github", parts: [{ id: "mcp:github", on: true }] }] },
    net: { dns },
  };
  expect(
    (await githubSignIn(ctx as unknown as Parameters<typeof githubSignIn>[0], { action: "identity" })).state,
  ).toBe("unavailable");
  expect(dns).not.toHaveBeenCalled();
});
