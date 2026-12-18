import { createHash } from "node:crypto";
import { reservedServer, isStandardEnv, type McpSpec, type McpTransports } from "@ion/adapter-kit";
import { loadUserConfig } from "@ion/config";
import type { FreshToken } from "../gateway/upstream.js";
import type { OAuth } from "../secrets/oauth.js";
import { fillServer, type Lookup, refsOf } from "./fill.js";
import type { Tools } from "./index.js";
import type { McpServer } from "./mcp-file.js";
import { consentOf, turnedOn } from "./on.js";

/** A server a run goes without, and why, in a line for its chat (its name only, never a value). */
export type Skipped = { id: string; text: string };

/**
 * A chat run's servers (yours, after ion's own), the ones it goes without, and every key and token they were given
 * (the run redacts these from all it stores).
 */
export type RunServers = {
  specs: McpSpec[];
  skipped: Skipped[];
  secrets: string[];
  /** For each remote server you signed in to: a token fresh for now (ion's gateway asks before each request). */
  fresh: Record<string, FreshToken>;
  /** Every `${NAME}` in mcp.json, on or off (never ion's own): the agent's process doesn't inherit these. */
  refs: string[];
};

/** The agent a run is on: its name and the kinds of server it takes. */
export type RunAgent = { ionRequest?: string; label: string; takes: McpTransports };

export const without = (id: string, why: string): Skipped => ({
  id,
  text: `${why}, so this chat runs without it.`,
});

type Deps = {
  reservedNames?: () => string[];
  tools: Tools;
  oauth: Pick<OAuth, "status" | "freshToken">;
  configFile: string;
};

/** What filling a server needs: your keys (keychain, then ion's environment) and your sign-ins. */
export type Fill = {
  reserved?: string[];
  lookup: Lookup;
  oauth: Pick<OAuth, "status" | "freshToken">;
};

/** A header that holds a key: a `${NAME}` filled from your keys or ion's environment, or an Authorization one. */
const holdsKey = (raw: McpServer & { transport: "http" }) =>
  Object.entries(raw.headers).some(([k, v]) => v.includes("${") || k.toLowerCase() === "authorization");

/**
 * A remote server whose headers hold no key and that asks for a sign-in gets a fresh token (refreshed if it's about
 * to expire) beside its own headers; none (never signed in, sign in again, its sign-in can't be reached) means the
 * run goes without it.
 */
async function signedIn(
  d: Fill,
  raw: McpServer & { transport: "http" },
  s: McpServer & { transport: "http" },
  shown: string,
): Promise<Given | Skipped> {
  const spec: McpSpec = { ...s };
  if (holdsKey(raw)) return spec;
  const status = await d.oauth.status(s.name, { probe: true });
  if (!status) return spec;
  const token = status === "sign in" ? null : await d.oauth.freshToken(s.name);
  if (token) return { ...spec, headers: { ...s.headers, Authorization: `Bearer ${token}` }, oauth: true };
  const now = status === "sign in" ? status : await d.oauth.status(s.name);
  return now === "sign in" || now === "sign in again"
    ? without(shown, `${shown} isn't signed in`)
    : without(shown, `${shown} can't be reached`);
}

/** A server as given to the run; `oauth`: its Authorization is a token from your sign-in. */
export type Given = McpSpec & { oauth?: true };

/**
 * One server you turned on, as the run gets it, or why it goes without. `shown`: its name in the chat (a plugin's
 * server is kept under its plugin's id, `s.name`).
 */
export async function specOf(
  d: Fill,
  s: McpServer,
  agent: RunAgent,
  shown = s.name,
): Promise<Given | Skipped> {
  // Every server reaches the agent at ion's URL for it (a local one ion runs itself): the agent needs only http.
  if (!agent.takes.http) return without(shown, `${agent.label} can't use ${shown}`);
  const filled = await fillServer(s, d.lookup).catch(() => ({ missing: [], keychain: "" }));
  if ("keychain" in filled) return without(shown, `ion can't read your keychain for ${shown}`);
  if (!("server" in filled)) return without(shown, `${shown} needs a key`);
  const f = filled.server;
  // A URL or command can become recognizable only after variable expansion.
  if (reservedServer(d.reserved ?? [], shown, f)) return without(shown, "Use the installed app");
  if (f.transport === "http" && s.transport === "http") return signedIn(d, s, f, shown);
  // What ion asks about when its sandbox blocks it (the user, 2026-11-29): by name, tied to what mcp.json runs.
  return { ...f, ...(f.transport === "stdio" ? { letOut: ownLetOut(s) } : {}) };
}

/** Your server as ion asks about letting it out of the sandbox: by its name, tied to what mcp.json says it runs. */
export const ownLetOut = (s: McpServer): { key: string; hash: string } => ({
  key: `server:${s.name}`,
  hash: createHash("sha256").update(JSON.stringify(s)).digest("hex").slice(0, 32),
});

/** Values long enough to redact without hiding ordinary words. */
export const SECRET_MIN = 8;

/** The keys and tokens a server was given: its header and env values, a bearer's token, and each `${NAME}`'s value. */
export async function secretsOf(d: Fill, raw: McpServer, spec: McpSpec): Promise<string[]> {
  const given = Object.values(spec.transport === "http" ? spec.headers : spec.env);
  const bearers = given.map((v) => v.replace(/^Bearer\s+/i, ""));
  // A standard variable's value (`${HOME}`) isn't a key: never redacted or left out.
  const named = refsOf(raw).filter((n) => !isStandardEnv(n));
  const refs = await Promise.all(named.map((n) => d.lookup(n, raw.name).catch(() => null)));
  return [...given, ...bearers, ...refs].filter((v): v is string => !!v && v.length >= SECRET_MIN);
}

/**
 * Your servers for a chat's run, read at its start (it keeps them through its retries): the ones you turned on that
 * still run what you turned on, with their `${NAME}`s filled and a fresh token for one you signed in to. Never for
 * ion's own turns or the judge.
 */
export function serversFor(d: Deps): (agent: RunAgent) => Promise<RunServers> {
  return async (agent) => {
    const on = turnedOn(loadUserConfig(d.configFile).config.tools.mcpOn);
    const all = d.tools.read().servers;
    const refs = [...new Set(all.flatMap(refsOf))].filter((n) => !/^ion_/i.test(n) && !isStandardEnv(n));
    const out: RunServers = { specs: [], skipped: [], secrets: [], fresh: {}, refs };
    const reserved = d.reservedNames?.() ?? [];
    const fill: Fill = { oauth: d.oauth, lookup: d.tools.lookup, reserved };
    for (const s of all.filter((s) => !reservedServer(reserved, s.name, s))) {
      if (!(await consentOf(d.tools, s, on)).on) continue;
      const r = await specOf(fill, s, agent);
      if ("text" in r) out.skipped.push(r);
      else {
        const { oauth, ...spec } = r;
        out.specs.push(spec as McpSpec);
        if (oauth) out.fresh[s.name] = () => d.oauth.freshToken(s.name);
        out.secrets.push(...(await secretsOf(fill, s, spec as McpSpec)));
      }
    }
    out.secrets = [...new Set(out.secrets)];
    return out;
  };
}
