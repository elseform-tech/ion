import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { reservedServer, agentEnv, type EnvDrop, type McpSpec } from "@ion/adapter-kit";
import { loadUserConfig, ownToolsOn, type UserConfig } from "@ion/config";
import { bold } from "@ion/schema";
import { harnessIds } from "../adapters/registry.js";
import { agentHomeOf } from "../access/runner.js";
import { leftOutFor, type RunSkills, skillsFor } from "../skills/run.js";
import { standardLaunch } from "./import.js";
import { claudeOwnForRun, type RepoOn, type RepoState, repoKey, repoMaterial, runsRepoCode } from "./own.js";
import { envDropOf } from "./env-drop.js";
import { turnedOn } from "./on.js";
import { type Sign, sameMark } from "../secrets/consent-key.js";

/** By agent id: its "Use its own tools" switch. */
export const ownSwitches = (c: Pick<UserConfig, "agents">): Record<string, boolean> =>
  Object.fromEntries(harnessIds().map((id) => [id, ownToolsOn(c, id)]));

/** Where your agents keep their config: your home (and ion's environment), or a stand-in one (tests, the tour). */
export const agentsHomeOf = (skills: { home: string }) => ({
  home: skills.home,
  env: skills.home === homedir() ? process.env : {},
});

/** What a chat's run brings of its agent's own (Claude Code: its servers, read for it here), and the values to redact. */
export type OwnForRun = {
  ownTools: boolean;
  ownServers?: McpSpec[];
  secrets: string[];
};

export type RunOwn = {
  forRun(r: Asking & { harness: string; cwd: string }): Promise<OwnForRun>;
};

/** The run a question is asked in. */
type Asking = { runId: string; chatId: string; projectId: string };

/** Asks you in the run's chat: true for "Allow for this chat", false for No, null when you didn't answer in time. */
export type AskInChat = (r: Asking, text: string, command: string) => Promise<boolean | null>;

/**
 * Your answers about repo servers, per chat (task review, 2026-11-21: a No is kept too, and both stay after ion
 * restarts): in ion's data folder, keyed by a hash of chat, project, server and its definition.
 */
function repoAnswers(dataDir: string) {
  const file = join(dataDir, "repo-answers.json");
  let all: Record<string, boolean> | null = null;
  const load = () => {
    if (all) return all;
    try {
      all = JSON.parse(readFileSync(file, "utf8")) as Record<string, boolean>;
    } catch {
      all = {};
    }
    return all;
  };
  const hash = (key: string) => createHash("sha256").update(key).digest("hex");
  return {
    get: (key: string): boolean | undefined => load()[hash(key)],
    set(key: string, yes: boolean) {
      load()[hash(key)] = yes;
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
      renameSync(tmp, file);
    },
  };
}
type RepoAnswers = ReturnType<typeof repoAnswers>;

/**
 * A chat run's agent's own tools (the user, 2026-11-21: on by default, "Use its own tools" per agent). Codex, opencode
 * and Grok load theirs themselves (the adapter is told); Claude Code's servers are read here and passed. No agent's
 * own plugins come (the user, 2026-11-29: only what ion's Plugins page has on).
 */
export function runOwnOf(o: {
  reservedNames?: () => string[];
  home: string;
  dataDir: string;
  configFile: string;
  sign: Sign;
  /** ion's environment (a stand-in in tests); only what an agent may have of it fills `${VAR}`. */
  env?: NodeJS.ProcessEnv;
  /** Asks you in a chat about a repo's server that runs the repo's own code; none: it doesn't come. */
  ask?: AskInChat;
}): RunOwn {
  /** Your answers about repo servers, each for its chat only. */
  const allowed = repoAnswers(o.dataDir);
  return {
    async forRun(r) {
      const { config } = loadUserConfig(o.configFile);
      const ownTools = ownToolsOn(config, r.harness);
      if (!ownTools || r.harness !== "claude-code") return { ownTools, secrets: [] };
      const found = config.projects.find((p) => p.id === r.projectId)?.path;
      const project = found ?? r.cwd;
      const env = agentOnly(o.env ?? agentsHomeOf(o).env, await envDropOf(o.configFile));
      const names = o.reservedNames?.() ?? [];
      const lasting = repoConsent(o.sign, project, config.tools.repoOn);
      // A project ion can't find: a repo's servers stay out (task review, 2026-11-21), never run from the worktree.
      const repoOn: RepoOn = async (name, v) => {
        if (!found || reservedServer(names, name, v)) return false;
        return runsRepoCode(v) ? askedFor(o.ask, allowed, { ...r, project, name, v }) : lasting(name, v);
      };
      const own = await claudeOwnForRun({ home: o.home, env, project, repoOn });
      // A server left out (its name is ion's): one plain line in the daemon's log.
      for (const line of own.lines) console.warn(`own tools: ${line}`);
      const ownServers = own.servers.filter((s) => !reservedServer(names, s.name, s));
      return { ownTools, ownServers, secrets: own.secrets };
    },
  };
}

/**
 * What fills `${VAR}` in an agent's own server (security review, 2026-11-21): the environment an agent may have, less
 * every variable of ion's own (`ION_*`: run keys, ion's settings), never ion's whole environment.
 */
const agentOnly = (env: NodeJS.ProcessEnv, drop: EnvDrop): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(agentEnv(env, drop)).filter(([k]) => !k.startsWith("ION_")));

/** Whether you turned on a repo's server, exactly as it is now (its record verifies with ion's key). */
export const repoState =
  (sign: Sign, repoOn: string[]): RepoState =>
  async (project, name, v) => {
    // Code from the repo has no lasting consent: it's asked about in each chat.
    if (runsRepoCode(v)) return { on: false, new: true, asks: true };
    const was = turnedOn(repoOn).get(repoKey(project, name));
    if (was === undefined) return { on: false, new: true };
    const now = await sign(repoMaterial(project, name, v)).catch(() => null);
    if (now === null) return { on: false };
    return sameMark(was, now) ? { on: true } : { on: false, changed: true };
  };

/**
 * A repo server that runs the repo's own code, for one chat (ruling, 2026-11-21): allowed already in this chat, else
 * asked there now ("<project>'s .mcp.json wants to start <server>, which runs the repo's own code"); no one to ask: it doesn't come.
 */
async function askedFor(
  ask: AskInChat | undefined,
  answers: RepoAnswers,
  a: Asking & { project: string; name: string; v: unknown },
): Promise<boolean> {
  const key = JSON.stringify([a.chatId, a.project, a.name, a.v]);
  const said = answers.get(key);
  if (said !== undefined) return said;
  // The name passed the name rule (own.ts); in bold, so it reads as a name, not words of the question (the question
  // box redesign, the user, 2026-11-30).
  const file = bold(`${basename(a.project)}'s .mcp.json`);
  const text = `${file} wants to start ${bold(a.name)}, which runs the repo's own code.`;
  const yes = (await ask?.(a, text, whatItRuns(a.v)).catch(() => null)) ?? null;
  if (yes !== null) answers.set(key, yes);
  return yes === true;
}

/** What a repo's local server runs, as written, and the names of its env (never their values). */
function whatItRuns(v: unknown): string {
  const l = isLaunch(v);
  if (!l) return "";
  const env = Object.keys(l.env);
  return [[l.command, ...l.args].join(" "), ...(env.length ? [`Env: ${env.join(", ")}`] : [])].join("\n");
}

const isLaunch = (v: unknown) => {
  const l = typeof v === "object" && v !== null ? standardLaunch(v as Record<string, unknown>) : null;
  return l?.kind === "stdio" ? l : null;
};

/** For a run in this project: a repo server comes only while it's on. */
const repoConsent =
  (sign: Sign, project: string, repoOn: string[]): RepoOn =>
  async (name, v) =>
    (await repoState(sign, repoOn)(project, name, v)).on;

/** A run's own tools; one ion can't read is said in the daemon's log and the run goes on with its agent's own off. */
const ownFor = (own: RunOwn | undefined, l: Parameters<RunOwn["forRun"]>[0]): Promise<OwnForRun> =>
  (own?.forRun(l) ?? Promise.resolve({ ownTools: false, secrets: [] })).catch((e: Error) => {
    console.warn(`own tools: a run's agent's own tools couldn't be read: ${e.name}`);
    return { ownTools: false, secrets: [] };
  });

/**
 * What the agent is told of its own: whether to bring it (Claude Code's servers come as ion's URLs), and its home of
 * ion's making where it has one (Grok; the user, 2026-11-29: only what ion gives it loads).
 */
export const ownOpts = (
  l: { own?: OwnForRun; runId: string; leaveOut?: { skills: string[] } },
  dataDir: string,
  servers: string[] = [],
) => ({
  ...(l.own?.ownTools ? { ownTools: true } : {}),
  // Its own skills named like ion's are left out (the user, 2026-11-29: ion's wins).
  leaveOut: { skills: l.leaveOut?.skills ?? [], servers },
  agentHome: agentHomeOf(dataDir, l.runId),
});

/** A run's folders in ion's data folder, at its end: its skills plugin and its agent's home (never holding it up). */
export function dropRunFolders(ctx: { skills?: RunSkills; dataDir: string }, runId: string): void {
  void ctx.skills?.remove(runId).catch(() => {});
  void rm(agentHomeOf(ctx.dataDir, runId), { recursive: true, force: true }).catch(() => {});
}

/**
 * Your servers for a run, then its agent's own that ion runs for it (Claude Code's; task review, 2026-11-21): through
 * ion's gateway like yours, a local one started by ion in the run's own folder with only its own values, never by the
 * agent in the worktree with the agent's environment. Your names win.
 */
export function withOwnServers<T extends { specs: McpSpec[]; secrets: string[] }>(
  yours: T,
  own?: OwnForRun,
): T {
  const taken = new Set(["ion", ...yours.specs.map((s) => s.name.toLowerCase())]);
  const theirs = (own?.ownServers ?? []).filter((s) => !taken.has(s.name.toLowerCase()));
  return {
    ...yours,
    specs: [...yours.specs, ...theirs],
    secrets: [...yours.secrets, ...(own?.secrets ?? [])],
  };
}

/** A chat run's skills plugin (null: none) and its agent's own tools. */
export async function skillsAndOwn(
  ctx: { skills?: RunSkills; own?: RunOwn },
  l: {
    runId: string;
    chatId: string;
    projectId: string;
    cwd: string;
    h: { adapter: { id: string } };
    noIonTools?: true;
  },
): Promise<{ pluginDir?: string; own: OwnForRun; leaveOut?: { skills: string[] } }> {
  const skills = (await skillsFor(ctx.skills, l)) ?? undefined;
  const own = await ownFor(ctx.own, { ...l, harness: l.h.adapter.id });
  // ion's skills off: none of its to win, nothing of the agent's own left out.
  const out = own.ownTools && !l.noIonTools ? await leftOutFor(ctx.skills, l) : [];
  return {
    own,
    ...(skills ? { pluginDir: skills } : {}),
    ...(out.length ? { leaveOut: { skills: out } } : {}),
  };
}
