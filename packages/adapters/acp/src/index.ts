import {
  cachedCatalog,
  type CatalogReader,
  type CatalogStore,
  capabilitiesWith,
  type HarnessAdapter,
  readVersion,
  runLogout,
  type StartOpts,
  startLogin,
  whichAgent,
  withPaths,
} from "@ion/adapter-kit";
import type { Billing, Capabilities } from "@ion/schema";
import {
  type ConnectOpts,
  connect,
  type ProbePlace,
  probeModels,
  probeSignedIn,
  readGrokUsage,
  setOption,
  setUpOutside,
} from "./connection.js";
import { bareConnect, REFUSE_ALL } from "./bare.js";

export { closeWarm } from "./bare.js";
import type { GateEnv } from "./gate.js";
import type { AcpHarness } from "./harnesses.js";
import { startAcpSession } from "./session.js";

/** An agent that says nothing at all this long after a prompt is stuck (an expired key does this to opencode). */
const SILENCE_MS = 120_000;

const silenceOf = (h: AcpHarness) => ({
  ms: h.silenceMs ?? SILENCE_MS,
  why: `${h.label} didn't answer. Check that it's signed in: ${h.loginHint}`,
});

export { type AcpHarness, GROK_BUILD, OPENCODE } from "./harnesses.js";
export type { ProbePlace } from "./connection.js";

/** What the adapter is given: how to find the agent, how long a start may take, where its checks open it. */
export type AcpDeps = {
  which?: (bin: string) => string | null;
  startTimeoutMs?: number;
  /** Where and how its sign-in and model checks open the agent (the daemon's sandbox, in ion's data folder). */
  probes?: () => ProbePlace;
  /** Where its last live model list is kept (the daemon's data folder), shown at once after a restart. */
  saved?: CatalogStore;
};

/** Everything but the model list, which comes from the agent itself. */
const CAPABILITIES: Omit<Capabilities, "models" | "defaultModel" | "modelsLive"> = {
  effort: { levels: ["low", "medium", "high"], canDisableThinking: false },
  thinking: "summary",
  approvals: "interactive",
  resume: true,
  interrupt: true,
  images: false,
  mcp: true,
  skills: false,
  usage: "cost",
};

/** What the agent brings of its own (its tools, hooks, trust) and how it takes "/" picks, as its harness says. */
const ownOf = (h: AcpHarness) => ({
  ...(h.ownTools ? { ownTools: true as const } : {}),
  ...(h.noWeb ? { noWeb: true as const } : {}),
  ...(h.lean ? { leanFresh: true as const } : {}),
  ...(h.picks ? { picks: h.picks } : {}),
  ...(h.ownHooks ? { ownHooks: true as const } : {}),
  ...(h.ownOff ? { ownOff: h.ownOff } : {}),
  ...(h.ownTrust ? { ownTrust: true as const } : {}),
  ...(h.contextTokens ? { contextTokens: h.contextTokens } : {}),
  ...(h.judge ? { judge: h.judge } : {}),
  ...(h.brain ? { brain: h.brain } : {}),
});

function grokUsageOf(h: AcpHarness, binary: () => string | null, deps: AcpDeps) {
  if (h.id !== "grok-build") return {};
  return {
    async readUsage(signal: AbortSignal) {
      const path = binary();
      const opts = { timeoutMs: deps.startTimeoutMs, place: deps.probes?.() };
      return path ? readGrokUsage(h, path, opts, signal) : null;
    },
  };
}

/** One adapter for any agent that speaks ACP over stdio (Grok Build, opencode, …). */
export function createAcpAdapter(h: AcpHarness, deps: AcpDeps = {}): HarnessAdapter {
  const which = deps.which ?? ((b: string) => whichAgent(b));
  const binary = () => which(h.bin);
  const catalog = acpCatalog(h, binary, deps);
  return {
    id: h.id,
    workerModels: h.workerModels,
    // ion's sandbox around the agent's process: neither opencode nor Grok has one of its own that keeps a folder away.
    sandbox: "ion",
    async detect() {
      const path = binary();
      if (!path) return { installed: false };
      const version = await readVersion(path, h.versionArgs);
      return { installed: true, ...(version ? { version } : {}), path };
    },
    auth: {
      async status() {
        const path = binary();
        if (!path) return { signedIn: false, method: "Not installed" };
        const probe = await probeSignedIn(h, path, {
          timeoutMs: deps.startTimeoutMs,
          place: deps.probes?.(),
        });
        const slow = h.notResponding?.() ?? "Not responding";
        const method = { yes: "Signed in", no: "Not signed in", "not-responding": slow }[probe];
        const billing = probe === "yes" ? h.billing : undefined;
        return { signedIn: probe === "yes", method, ...(billing ? { billing } : {}) };
      },
      login: {
        command: h.loginHint,
        ...(h.loginInApp
          ? { start: (signal: AbortSignal) => startLogin(installed(h, binary()), h.loginArgs, { signal }) }
          : {}),
      },
      logout: {
        command: h.logoutHint,
        ...(h.logoutInApp ? { run: () => runLogout(installed(h, binary()), h.logoutArgs) } : {}),
      },
    },
    ...(h.toCall ? { gateCall: h.toCall } : {}),
    ...(h.toClaude ? { claudeCall: h.toClaude } : {}),
    ...(h.toAfter ? { afterCall: h.toAfter } : {}),
    ...(h.billingOf ? { billingOf: billingWith(h, binary) } : {}),
    ...grokUsageOf(h, binary, deps),
    capabilities: capabilitiesWith(CAPABILITIES, catalog),
    refreshModels: refreshing(h, binary, catalog),
    mcpTransports: { http: h.mcpHttp ?? true },
    ...ownOf(h),
    start: (opts) => startAcp(h, binary(), deps, opts),
  };
}

/** Its model list read again now; the nightly upkeep refreshes the agent's own model cache first (opencode's). */
function refreshing(h: AcpHarness, binary: () => string | null, catalog: CatalogReader) {
  return async (o?: { upkeep?: boolean }): Promise<boolean> => {
    const path = binary();
    if (o?.upkeep && path) await h.refreshCache?.(path);
    return catalog.refresh();
  };
}

/** Its binary, or why it can't sign in or out. */
function installed(h: AcpHarness, path: string | null): string {
  if (!path) throw new Error(`${h.label} isn't installed`);
  return path;
}

/** How the models ion ran on it bill (null: its default), as the agent says, kept 10 minutes per set of models. */
function billingWith(h: AcpHarness, binary: () => string | null) {
  const kept = new Map<string, { at: number; billing: Promise<Billing | undefined> }>();
  return (models: (string | null)[]): Promise<Billing | undefined> => {
    const path = binary();
    const named = [...new Set(models.map((m) => m ?? h.defaultModel).filter((m): m is string => !!m))].sort();
    if (!path || !h.billingOf || !named.length) return Promise.resolve(undefined);
    const key = named.join("\n");
    const k = kept.get(key);
    if (k && Date.now() - k.at < 600_000) return k.billing;
    const billing = h.billingOf(path, named).catch(() => undefined);
    kept.set(key, { at: Date.now(), billing });
    return billing;
  };
}

/** A chat's run (or ion's judge, bare) on the agent. */
async function startAcp(h: AcpHarness, path: string | null, deps: AcpDeps, opts: StartOpts) {
  if (!path) throw new Error(`${h.label} isn't installed`);
  // Not set up yet: once outside the sandbox first, where it can write ion's folder for it.
  if (opts.sandbox && h.prepare && !h.prepare(opts.ownTools))
    await setUpOutside(h, path, {
      ownTools: !!opts.ownTools,
      timeoutMs: deps.startTimeoutMs,
      signal: opts.signal,
    });
  opts.signal.throwIfAborted();
  // The chat's folder, session, MCP server, gate and env (ConnectOpts reads only those). ion's judge (bare): a
  // session of a warm agent with no tools, on the harness's fast model and low effort.
  const c = opts.bare
    ? await bareConnect(h, path, bareOpts(h, opts, deps.startTimeoutMs), opts.bareHome)
    : await connect(h, path, {
        ...{ ...opts, ...withSkills(h, opts, ownStart(h, opts)) },
        timeoutMs: deps.startTimeoutMs,
      });
  const want = wanted(h, opts);
  const model = (await setOption(c, "model", want.model)) ?? h.defaultModel ?? "default";
  await setOption(c, "thought_level", want.effort === "max" ? "high" : want.effort);
  return startAcpSession(
    c,
    { ...opts, effort: want.effort },
    {
      ...{ harness: h.id, model, silent: silenceOf(h) },
      ...(h.fullTokens ? { fullTokens: true } : {}),
      // A new session's total is all this run's; a resumed one's less what it had cost.
      ...(h.costTotal ? { costBefore: opts.resume ? (opts.costBefore ?? 0) : 0 } : {}),
    },
  );
}

/**
 * The run's plugin folder of skills, the harness's way (a chat's run; ion's own turns get none), on top of what's
 * given (a start with no web's command line and env: Task 2 review, Minor 7, neither drops the other).
 */
function withSkills(h: AcpHarness, opts: StartOpts, o: Partial<ConnectOpts>): Partial<ConnectOpts> {
  if (!h.skills || opts.bare || opts.lean) return o;
  const s = h.skills(opts.pluginDir, !!opts.ownTools, o.args ?? h.args, precedence(opts));
  const lastEnv = { ...o.lastEnv, ...s.env };
  return { ...o, ...(s.args ? { args: s.args } : {}), ...(Object.keys(lastEnv).length ? { lastEnv } : {}) };
}

/** A start with no web (ion's dream): the harness's way to turn its web off, or an error when it has none. */
function noWebOpts(h: AcpHarness, opts: StartOpts): Partial<ConnectOpts> {
  if (!opts.noWeb) return {};
  if (!h.noWeb) throw new Error(`${h.label} can't turn its web off`);
  const nw = h.noWeb({ dir: opts.bareHome ?? opts.cwd, own: !!opts.ownTools });
  return {
    ...(nw.args ? { args: nw.args } : {}),
    ...(nw.env ? { lastEnv: nw.env } : {}),
    ...(opts.sandbox && nw.read ? { sandbox: withPaths(opts.sandbox, { read: nw.read }) } : {}),
  };
}

/**
 * What ion's own turn starts with (Plan 22 Task 4): its web off (Dream), and without your personal setup where the
 * harness can (`lean`), both in ion's folder for it.
 */
function ownStart(h: AcpHarness, opts: StartOpts): Partial<ConnectOpts> {
  const nw = noWebOpts(h, opts);
  if (opts.lean) nw.profile = opts.ionTurn ? "ion" : "lean";
  const gate = opts.gate ? { url: opts.gate.url, cwd: opts.cwd } : undefined;
  const lean = opts.lean ? h.lean?.(opts.lean, gate) : chatHome(h, opts, gate);
  if (!lean) return nw;
  const sandbox = nw.sandbox ?? opts.sandbox;
  return {
    ...nw,
    lastEnv: { ...nw.lastEnv, ...lean.env },
    ...(sandbox ? { sandbox: withPaths(sandbox, lean.paths) } : {}),
  };
}

/** A chat's run in a home of ion's making, where the harness has one (Grok; the user, 2026-11-29). */
function chatHome(h: AcpHarness, opts: StartOpts, gate: GateEnv | undefined) {
  if (!opts.agentHome || !h.chat || opts.bare) return undefined;
  return h.chat(opts.agentHome, { own: !!opts.ownTools, ...(gate ? { gate } : {}), ...precedence(opts) });
}

/** ion's servers' names and the agent's own skills left out: ion's wins (the user, 2026-11-29). */
const precedence = (opts: StartOpts) => ({
  servers: [...(opts.mcpServers ?? []).map((s) => s.name), ...(opts.leaveOut?.servers ?? [])],
  leaveOut: opts.leaveOut?.skills ?? [],
});

/** The model and effort a start asks for: yours, else (ion's judge) the harness's fast model and low effort. */
function wanted(h: AcpHarness, opts: StartOpts): { model: string | null; effort: StartOpts["effort"] } {
  const bare = opts.bare ? h.bare : undefined;
  return { model: opts.model ?? bare?.model ?? h.defaultModel, effort: opts.effort ?? bare?.effort ?? null };
}

/**
 * A bare start's connection: the harness's bare command line, no servers, ion's gate pointed where every call is
 * refused (final review, 2026-11-22), in the judge's folder and sandbox.
 */
function bareOpts(h: AcpHarness, opts: StartOpts, timeoutMs?: number): ConnectOpts {
  const dir = opts.bareHome ?? opts.cwd;
  const own = h.bare?.paths?.(dir) ?? {};
  return {
    cwd: opts.cwd,
    gate: { url: REFUSE_ALL },
    env: { ION_GATE_URL: REFUSE_ALL },
    ...(opts.envDrop ? { envDrop: opts.envDrop } : {}),
    // The agent's own files (Grok's profile) in the daemon's folder for them, which it may only read.
    ...(opts.sandbox
      ? {
          sandbox: withPaths(opts.sandbox, {
            ...own,
            read: [...(own.read ?? []), ...(opts.bareHome ? [opts.bareHome] : [])],
          }),
        }
      : {}),
    ...(h.bare?.args ? { args: h.bare.args(dir) } : {}),
    ...(h.bare?.env ? { lastEnv: h.bare.env(dir) } : {}),
    ...(timeoutMs ? { timeoutMs } : {}),
  };
}

/** The agent's models (from a session opened without a prompt), the last live list kept (`deps.saved`). */
function acpCatalog(h: AcpHarness, binary: () => string | null, deps: AcpDeps) {
  return cachedCatalog(
    async (signal) => {
      const path = binary();
      if (!path) throw new Error(`${h.label} isn't installed`);
      const read = await probeModels(h, path, {
        timeoutMs: deps.startTimeoutMs,
        place: deps.probes?.(),
        signal,
      });
      return h.prices ? { ...read, models: await h.prices(path, read.models) } : read;
    },
    { fallback: { models: [], defaultModel: h.defaultModel }, ...(deps.saved ? { saved: deps.saved } : {}) },
  );
}
