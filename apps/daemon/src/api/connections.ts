import { nativePolicy } from "../access/native-app.js";
import type { GateCall } from "@ion/adapter-kit";
import type { UnsureLog } from "../access/unsure.js";
import type { Judge } from "../access/index.js";
import { IonServers } from "../ions/servers.js";
import { ownServerNames } from "./tools-picks.js";
import { githubRequested } from "../access/github.js";
import { userInfo } from "node:os";
import { ionPaths } from "@ion/config";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { skillReaders } from "../adapters/registry.js";
import type { Blocked } from "../decisions/blocked.js";
import type { Decisions } from "../decisions/index.js";
import { agentsHome } from "../env.js";
import { runOwnOf, type AskInChat } from "../tools/own-run.js";
import { ionLauncher } from "../runs/ion-bin.js";
import { type Secrets, systemSecrets } from "../secrets/index.js";
import { createOAuth, type OAuth, type OAuthDeps } from "../secrets/oauth.js";
import { systemNet, type Net } from "../secrets/oauth-net.js";
import { githubStorage, refreshGithub } from "../secrets/github.js";
import { createVault } from "../secrets/vault.js";
import { createSkills, ionSkillsDir, type Skills } from "../skills/index.js";
import { runSkillsOf } from "../skills/run.js";
import type { Db, EventStore } from "../store/index.js";
import { setDropLookup } from "../tools/env-drop.js";
import { createTools, type Tools } from "../tools/index.js";
import { ionToolsOff } from "../runs/config-reads.js";
import { chatServersOf, pluginRemote, reservedNames } from "../tools/plugin-servers.js";
import { serversFor } from "../tools/run-servers.js";
import { cliOf } from "./run-calls.js";

type ConnOpts = { configFile: string; dataDir: string; secrets?: Secrets; net?: Net; home?: string };

/** Your connections (mcp.json beside the config file) and the keychain. */
const toolsOf = (o: Pick<ConnOpts, "configFile" | "secrets" | "dataDir">) => {
  const secrets = o.secrets ?? systemSecrets();
  const defaults = ionPaths({ HOME: userInfo().homedir });
  const legacy = o.dataDir === defaults.dataDir && o.configFile === defaults.configFile;
  // Tokens are too big for the keychain: they're in the vault, whose key is in the keychain.
  const tokens = createVault({ dir: join(o.dataDir, "vault"), keychain: secrets });
  return createTools({
    configFile: o.configFile,
    secrets: githubStorage(secrets, tokens, legacy),
    tokens,
  });
};

/**
 * Signing in to your remote servers, and a plugin's (`plugin:<plugin>:<server>`): your browser comes back to ion's
 * callback port, tokens go to the vault.
 */
const oauthOf = (
  tools: Tools,
  store: EventStore,
  net: Net | undefined,
  plugin: OAuthDeps["resolve"],
): OAuth =>
  createOAuth({
    ...{ secrets: tools.tokens, store },
    resolve: (id: string) => (id.startsWith("plugin:") ? plugin(id) : tools.remote(id)),
    ...(net ? { net } : {}),
  });

/** Your connections (mcp.json, keys) and signing in to them. */
export function connectionsOf(
  opts: { configFile: string; dataDir: string; secrets?: Secrets; net?: Net; home?: string },
  { store, db }: { store: EventStore; db: Db },
  late: { decisions?: Decisions },
) {
  const tools = toolsOf(opts);
  // Your keys, as filling reads them (keychain, then ion's environment), for what no agent may inherit.
  setDropLookup(tools.lookup);
  const skills = skillsOf(opts, tools);
  const cli = cliOf({ ...opts, sign: tools.sign, db, store });
  // What a chat's run gets besides your servers: your skills and plugin skills, and its agent's own tools.
  const reserved = () => reservedNames(cli.plugins);
  const forRuns = {
    reservedNames: reserved,
    skills: runSkillsOf(skills, opts.configFile, cli.plugins),
    own: runOwnOf({
      reservedNames: reserved,
      home: skills.home,
      dataDir: opts.dataDir,
      configFile: opts.configFile,
      sign: tools.sign,
      ask: repoAsker(late),
    }),
  };
  const ionBin = ionLauncher(opts.dataDir);
  const plugins = { plugins: cli.plugins, dataDir: opts.dataDir };
  const oauth = oauthOf(tools, store, opts.net, pluginRemote({ ...plugins, secrets: tools.secrets }));
  const base = serversFor({ tools, oauth, configFile: opts.configFile, reservedNames: reserved });
  const renew = (rejected?: string) =>
    refreshGithub({ keys: tools.secrets, plugins: cli.plugins, net: opts.net ?? systemNet }, rejected);
  const chatServers = chatServersOf(base, { ...plugins, secrets: tools.secrets, oauth, renew });
  const servers: typeof base = (agent) =>
    githubRequested(agent.ionRequest ?? "") && !ionToolsOff(opts.configFile).noIonTools
      ? chatServers(agent)
      : base(agent);
  return { tools, oauth, skills, forRuns, cli, reservedNames: reserved, ionBin, servers, chatServers };
}

/** Your agents' skills; plugins left by runs ion didn't see end are removed first. */
function skillsOf(opts: { dataDir: string; configFile: string; home?: string }, tools: Tools): Skills {
  const skills = createSkills({
    ...{ home: opts.home ?? agentsHome(), dataDir: opts.dataDir, ionDir: ionSkillsDir(opts.configFile) },
    ...{ sign: tools.sign, readers: skillReaders() },
  });
  try {
    skills.sweep();
  } catch {
    // A folder ion can't remove now is made afresh per run anyway.
  }
  return skills;
}

/** Your answer to a repo server's question: yes, no, or none in time (not kept: ion asks again). */
const HELD_ANSWER = { allow: true, deny: false, timeout: null } as const;

/**
 * Asks in a run's chat about a repo's server that runs the repo's own code (ruling, 2026-11-21): "Allow for this chat"
 * lets it start in that chat; no answer in 4 minutes is a no.
 */
const repoAsker =
  (late: { decisions?: Decisions }): AskInChat =>
  async (r, text, command) => {
    const b: Blocked = {
      requestId: `repo-${randomUUID()}`,
      summary: text,
      reason: command,
      key: `repo ${text}`,
      repo: true,
    };
    const h = await late.decisions?.askBlocked({ kind: "run", ...r }, b);
    return HELD_ANSWER[h ?? "timeout"];
  };

/** A call Auto's judge wasn't sure of, kept for its log; said once in the daemon's log when it's new. */
function noteUnsure(unsure: UnsureLog, c: GateCall): void {
  const note = unsure.add({ ...c, input: c.input });
  if (note) console.warn(note);
}

export function ionConnections(
  opts: ConnOpts,
  conn: ReturnType<typeof connectionsOf>,
  judge: Judge,
  unsure: UnsureLog,
) {
  const { tools, skills, servers, cli } = conn;
  // Your servers for ions' turns: only what reads, as Auto's judge agrees (the user, 2026-11-21).
  const ownNames = (agent: string) => ownServerNames({ tools, skills, configFile: opts.configFile }, agent);
  const onUnsure = (c: GateCall) => noteUnsure(unsure, c);
  const nativeBlock = nativePolicy(opts.configFile, cli.plugins, () =>
    tools.read().servers.map((s) => s.name),
  );
  const ionServers = new IonServers({
    ...opts,
    nativeBlock,
    reservedNames: conn.reservedNames,
    servers,
    judge,
    ownNames,
    onUnsure,
  });
  return { ionServers, nativeBlock };
}
