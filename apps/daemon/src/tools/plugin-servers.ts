import { githubVersion } from "../secrets/github.js";
import { githubRequested } from "../access/github.js";
import { GITHUB_MCP } from "@ion/schema";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { reservedServer, isStandardEnv, whichOnPath, type McpSpec } from "@ion/adapter-kit";
import { keyAccount, oauthAccount, type Secrets } from "../secrets/index.js";
import { type Lookup, refsOf } from "./fill.js";
import { filledUrl } from "./index.js";
import { type McpServer, serverOf } from "./mcp-file.js";
import { fillStrings } from "./own.js";
import type { McpPart, Plugins } from "./plugins/index.js";
import { type Fill, type RunAgent, type RunServers, secretsOf, specOf, without } from "./run-servers.js";

/**
 * A plugin's MCP servers (Plan 24: "MCP servers run in ion's gateway, as today"): each part you turned on reaches a
 * chat's run the way your own connections do, as ion's URL for it, its keys and sign-in kept in ion. Ions may read GitHub on request. Plan 24 Task 6 builder found they never reached runs, 2026-11-29.
 */

/** The id a plugin's server's keys and sign-in are kept under; never a name in mcp.json (those have no colon). */
export const pluginServerId = (plugin: string, server: string) => `plugin:${plugin}:${server}`;

/** Its name in a chat (as the plugin names it). */
export const shownName = (p: Pick<McpPart, "id">) => p.id.slice(p.id.indexOf(":") + 1);

const SAFE = /[^A-Za-z0-9._-]/g;

/** `${CLAUDE_PLUGIN_DATA}`: a folder of its own in ion's data (beside Claude Code's own plugins', never theirs). */
const dataOf = (dataDir: string, plugin: string) =>
  join(dataDir, "plugin-data", "ion", plugin.replace(SAFE, "-"));

/**
 * A plugin's server as ion runs it, named by its id (its keys and sign-in): `${CLAUDE_PLUGIN_ROOT}` its folder in
 * ion's copy, `${CLAUDE_PLUGIN_DATA}` its own data folder. A server ion can't use: why, in plain words.
 */
export function pluginServerOf(p: McpPart, dataDir: string): McpServer | string {
  const fills = { CLAUDE_PLUGIN_ROOT: p.folder, CLAUDE_PLUGIN_DATA: dataOf(dataDir, p.plugin) };
  const s = serverOf(shownName(p), fillStrings(p.server, fills));
  if (typeof s === "string") return s;
  const name = pluginServerId(p.plugin, shownName(p));
  if (
    name === "plugin:github:github" &&
    refsOf(s).includes("GITHUB_TOKEN") &&
    (s.transport !== "http" ||
      s.url !== GITHUB_MCP ||
      s.headers.Authorization !== "Bearer ${GITHUB_TOKEN}" ||
      Object.keys(s.headers).length !== 1)
  )
    return "Review the GitHub endpoint";
  if (name === "plugin:github:github" && s.transport === "http" && s.url === GITHUB_MCP)
    return { ...s, name, headers: { ...s.headers, "X-MCP-Readonly": "true" } };
  return { ...s, name };
}

/** A plugin's server by its id (`plugin:<plugin>:<server>`), on or off; null: none, or ion can't use it. */
export async function pluginServer(
  plugins: Pick<Plugins, "servers">,
  dataDir: string,
  id: string,
): Promise<McpServer | null> {
  const p = (await plugins.servers()).find((x) => pluginServerId(x.plugin, shownName(x)) === id);
  const s = p ? pluginServerOf(p, dataDir) : null;
  return typeof s === "string" ? null : s;
}

/**
 * A plugin server's `${NAME}`s: only the keys you gave that server (kept under its id), never ion's environment
 * (security review, 2026-11-29: a plugin's .mcp.json could name ${GITHUB_TOKEN} and be sent yours). Its folder and
 * data folder are filled by ion before this.
 */
export const pluginLookup =
  (secrets: Pick<Secrets, "get">): Lookup =>
  async (name, server) => {
    if (!server?.startsWith("plugin:") || /^ion_/i.test(name)) return null;
    const value = await secrets.get(keyAccount(server, name));
    if (server !== "plugin:github:github" || name !== "GITHUB_TOKEN" || !value?.startsWith("{")) return value;
    return githubCredential(value)?.token ?? null;
  };

export function githubCredential(value: string | null) {
  if (!value) return null;
  if (!value.startsWith("{")) return { token: value, expires: 0 };
  try {
    const { token, expires, until } = JSON.parse(value);
    return typeof token === "string" && typeof expires === "number" && Date.now() < expires
      ? { token, expires: typeof until === "number" ? until : expires }
      : null;
  } catch {
    return null;
  }
}

/** For signing in: a plugin's remote server by id, its URL as filled in and where its tokens are kept. */
export const pluginRemote =
  (d: { plugins: Pick<Plugins, "servers">; dataDir: string; secrets: Pick<Secrets, "get"> }) =>
  async (id: string): Promise<{ url: string; account: string } | null> => {
    const s = await pluginServer(d.plugins, d.dataDir, id);
    if (s?.transport !== "http") return null;
    const url = await filledUrl(s, pluginLookup(d.secrets));
    return { url, account: oauthAccount(s.name, url) };
  };

// Even a paused app owns its names. Preview requires no credential lookup.
export function reservedNames(plugins: Pick<Plugins, "preview">): string[] {
  const names = plugins
    .preview()
    .flatMap((app) => [
      app.name,
      ...(app.parts ?? []).filter((p) => p.kind === "mcp").map((p) => p.id.slice(4)),
    ]);
  return [...new Set(names)];
}

export type PluginServersDeps = {
  renew?: (rejected?: string) => Promise<void>;
  plugins: Pick<Plugins, "servers" | "githubExpiry" | "preview">;
  /** Your keychain: a plugin server's keys are read only from here, under its own id. */
  secrets: Pick<Secrets, "get">;
  oauth: Fill["oauth"];
  dataDir: string;
};

const empty = (): RunServers => ({ specs: [], skipped: [], secrets: [], fresh: {}, refs: [] });
const lower = (n: string) => n.toLowerCase();

/**
 * A local one may read its plugin's folder (in ion's, which the sandbox denies), never write it. Blocked by the
 * sandbox, ion asks about it by its part, tied to its files' hash (the user, 2026-11-29).
 */
const placed = (spec: McpSpec, name: string, p: McpPart, dataDir: string): McpSpec => {
  if (spec.transport !== "stdio") return { ...spec, name };
  mkdirSync(dataOf(dataDir, p.plugin), { recursive: true, mode: 0o700 });
  return { ...spec, name, read: [p.folder], letOut: { key: `plugin:${p.plugin}:${p.id}`, hash: p.hash } };
};

/** Bare commands use ion's PATH. Relative commands are resolved inside the run's sandbox. */
export function missingCommand(s: McpServer): string | undefined {
  if (s.transport === "stdio" && !s.command.includes("/") && !whichOnPath(s.command))
    return "Install the missing command or grant execute permission, then retry.";
  return undefined;
}

// A running chat may keep using its own grant, never a replacement belonging to a different account.
function githubGrant(d: PluginServersDeps & { fill: Fill }, server: string, spec: McpSpec) {
  if (
    server !== "plugin:github:github" ||
    spec.transport !== "http" ||
    spec.url !== GITHUB_MCP ||
    !spec.headers.Authorization
  )
    return undefined;
  const version = githubVersion(d.secrets);
  const current = () => githubVersion(d.secrets) === version;
  const bearer = spec.headers.Authorization;
  const active = () =>
    d.plugins
      .preview()
      .find(
        (p) =>
          p.source === "builtin:github" &&
          !p.disabled &&
          !p.setup &&
          p.parts?.some((x) => x.id === "mcp:github" && x.on),
      );
  const app = active();
  if (!app) return null;
  const sameGrant = async () => {
    const token = await d.fill.lookup("GITHUB_TOKEN", "plugin:github:github");
    return token && "Bearer " + token === bearer ? token : null;
  };
  const read = async () => {
    const token = await sameGrant();
    return current() && active() ? token : null;
  };
  return Object.assign(read, {
    builtinGithub: true as const,
    githubLogin: app.githubLogin,
    rejected: async () => {
      const token = await sameGrant();
      if (!token || !current()) return;
      if (d.renew && active()) return d.renew(token);
      d.plugins.githubExpiry(-1);
    },
  });
}

async function setupIssue(d: PluginServersDeps, s: McpServer) {
  const issue = missingCommand(s);
  if (issue || s.name !== "plugin:github:github" || !d.renew) return issue;
  return d.renew().then(
    () => undefined,
    () => "Couldn’t renew GitHub access. Retry in Connected Apps.",
  );
}

// Only GitHub has an account switch that can race credential lookup.
function accountGuard(d: PluginServersDeps, s: McpServer) {
  if (s.name !== "plugin:github:github") return () => true;
  const version = githubVersion(d.secrets);
  return () => version !== null && version === githubVersion(d.secrets);
}

function signInIssue(name: string) {
  return without(name, "Sign in to GitHub in Connected Apps.");
}

function setupFailure(s: McpServer, name: string, issue: ReturnType<typeof without>) {
  return s.name === "plugin:github:github" ? signInIssue(name) : issue;
}

/** One server's place in the run: given (with its keys to redact and a fresh token), or a line why not. */
async function addOne(
  d: PluginServersDeps & { fill: Fill },
  out: RunServers,
  p: McpPart,
  a: { agent: RunAgent; taken: Set<string> },
) {
  const name = shownName(p);
  const s = pluginServerOf(p, d.dataDir);
  if (typeof s === "string")
    return void out.skipped.push(without(name, `${name} (${p.plugin}) can't run: ${s}`));
  if (a.taken.has(lower(name)))
    return void out.skipped.push(without(name, `${p.plugin}'s ${name} has the name of another server`));
  const issue = await setupIssue(d, s);
  if (issue) return void out.skipped.push(without(name, issue));
  const current = accountGuard(d, s);
  const r = current() ? await specOf(d.fill, s, a.agent, name) : null;
  if (!r || !current())
    return void out.skipped.push(without(name, "The GitHub account changed during setup"));
  if ("text" in r) return void out.skipped.push(setupFailure(s, name, r));
  a.taken.add(lower(name));
  const { oauth, ...spec } = r;
  const grant = githubGrant(d, s.name, spec as McpSpec);
  if (grant === null) return void out.skipped.push(signInIssue(name));
  if (grant) out.fresh[name] = grant;
  out.specs.push(placed(spec as McpSpec, name, p, d.dataDir));
  if (oauth) out.fresh[name] = () => d.fill.oauth.freshToken(s.name);
  out.secrets.push(...(await secretsOf(d.fill, s, spec as McpSpec)));
}

// Only the pinned GitHub endpoint can reach an ion. Never launch a plugin command.
function ionGithub(s: McpServer | string) {
  return (
    typeof s !== "string" &&
    s.name === "plugin:github:github" &&
    s.transport === "http" &&
    s.url === GITHUB_MCP &&
    s.headers.Authorization === "Bearer ${GITHUB_TOKEN}"
  );
}

/**
 * The plugin servers you turned on for a chat's run, as `serversFor` gives yours: filled, with a fresh token for one
 * you signed in to, and the ones it goes without. `taken`: names already given (yours and ion's win).
 */
export function pluginServersFor(deps: PluginServersDeps) {
  const d = { ...deps, fill: { lookup: pluginLookup(deps.secrets), oauth: deps.oauth } };
  return async (agent: RunAgent, taken: string[]): Promise<RunServers> => {
    if (agent.ionRequest !== undefined && !githubRequested(agent.ionRequest)) return empty();
    const all = await d.plugins.servers();
    const builtins = d.plugins
      .preview()
      .filter((p) => p.source.startsWith("builtin:"))
      .map((p) => p.name);
    const out = empty();
    const names = new Set(["ion", ...taken].map(lower));
    for (const p of all) {
      const s = pluginServerOf(p, d.dataDir);
      if (agent.ionRequest !== undefined && !ionGithub(s)) continue;
      if (typeof s !== "string")
        out.refs.push(...refsOf(s).filter((n) => !/^ion_/i.test(n) && !isStandardEnv(n)));
      const reserved = builtins.filter((name) => name !== p.plugin);
      if (!p.on || reservedServer(reserved, shownName(p), s)) continue;
      await addOne({ ...d, fill: { ...d.fill, reserved } }, out, p, { agent, taken: names });
    }
    return { ...out, refs: [...new Set(out.refs)], secrets: [...new Set(out.secrets)] };
  };
}

type Servers = (agent: RunAgent) => Promise<RunServers>;

/**
 * A chat's servers: yours, then the plugin servers you turned on (your names win). Plugins that can't be read cost
 * only their servers, never yours.
 */
export function withPluginServers(
  yours: Servers,
  plugins: (agent: RunAgent, taken: string[]) => Promise<RunServers>,
): Servers {
  return async (agent) => {
    const y = await yours(agent);
    const p = await plugins(
      agent,
      y.specs.map((s) => s.name),
    ).catch((e: Error) => {
      console.warn(`plugins: a run's plugin servers couldn't be read: ${e.name}`);
      return empty();
    });
    return {
      specs: [...y.specs, ...p.specs],
      skipped: [...y.skipped, ...p.skipped],
      secrets: [...new Set([...y.secrets, ...p.secrets])],
      fresh: { ...p.fresh, ...y.fresh },
      refs: [...new Set([...y.refs, ...p.refs])],
    };
  };
}

/** A chat's servers: yours, then the plugin servers you turned on. */
export const chatServersOf = (yours: Servers, d: PluginServersDeps): Servers =>
  withPluginServers(yours, pluginServersFor(d));
