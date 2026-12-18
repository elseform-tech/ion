import { type ChildProcessByStdio, spawn } from "node:child_process";
import { join } from "node:path";
import { addAbortSignal, type Readable, type Writable } from "node:stream";
import {
  jitterDelay,
  agentEnv,
  type Catalog,
  createRpc,
  type EnvDrop,
  type HttpMcpSpec,
  reservedServer,
  ResumeFailed,
  type Rpc,
  pathsLetThrough,
  RpcError,
  type RunSandbox,
  type StartOpts,
} from "@ion/adapter-kit";
import type { UsageReading, UsageWindow } from "@ion/schema";
import { AFTER_HOOK, type HookTrust, hookArgs, hookCommand } from "./gate.js";
import { windowsOf } from "./map.js";

/** How to start Codex: its binary, and anything before ion's own arguments (tests run a script with Node). */
/** `envDrop`: what a chat's Codex may not inherit from ion's environment (your keys). */
/** `ownTools`: Codex brings its own servers (a chat with "Use its own tools" on); its hooks and plugins stay off. */
export type Launch = {
  bin: string;
  prefix: string[];
  timeoutMs: number;
  envDrop?: EnvDrop;
  ownTools?: boolean;
  sandbox?: RunSandbox;
};

export type Connection = {
  child: ChildProcessByStdio<Writable, Readable, null>;
  rpc: Rpc;
  threadId: string;
  model: string;
  /** How you signed in to Codex ("ChatGPT", "API key"), never who. */
  authMethod: string;
  /** ion's servers under another key in Codex (ion's wins on a shared name): that key → ion's name. */
  renamed: Record<string, string>;
};

type Io = Pick<Connection, "child" | "rpc">;

/**
 * Always, under ion: no background memory agent (it runs tools of its own, outside the chat) and no question card
 * (nobody can answer it headless; agents ask through ion's ask tool).
 */
const BASE_ARGS = ["-c", "features.memories=false", "-c", "features.default_mode_request_user_input=false"];
/**
 * Codex's own plugins (their servers and skills) never load under ion, whatever "Use its own tools" says (the user,
 * 2026-11-29: a worker chat gets what ion's Plugins page has on, nothing more); ion's plugin skills come as an extra
 * skill root (`skills/extraRoots/set`).
 */
const baseArgs = (l: Launch) => [...BASE_ARGS, "-c", "features.plugins=false", ...sandboxArgs(l.sandbox)];

const PROFILE = "ion-run";

/**
 * In a run's sandbox, Codex declines by itself every request to run outside it (task review, 2026-11-21: an escalation
 * reached ion as a plain command approval). Given as config: as a thread parameter Codex 0.153.2 refused it (live,
 * "granular requires experimentalApi capability").
 */
const GRANULAR =
  "approval_policy={granular={sandbox_approval=false,rules=true,mcp_elicitations=true,request_permissions=false,skill_approval=false}}";

/**
 * A chat's run in Codex's own sandbox with ion's folders out of reach (docs/research/sandbox.md): a permission
 * profile on top of its workspace one (writes only in the worktree), ion's folders "none" (no read, no write), the
 * run's own paths let through, the agent's config read-only, the network on as for ion's other agents. Paths only:
 * nothing secret on the command line.
 */
function sandboxArgs(sb: RunSandbox | undefined): string[] {
  if (!sb || sb.kind === "none") return [];
  // As ion's own sandboxes take them: no link inside ion's folders (security re-review 2, 2026-11-28).
  const p = pathsLetThrough(sb.paths);
  const entries = [
    ...p.deny.map((d) => [d, "none"]),
    ...[...p.read, ...p.noWrite].map((d) => [d, "read"]),
    ...p.write.map((d) => [d, "write"]),
  ];
  const fs = entries.map(([k, v]) => `${JSON.stringify(k)}=${JSON.stringify(v)}`).join(",");
  return [
    ...["-c", GRANULAR],
    ...["-c", `default_permissions="${PROFILE}"`, "-c", `permissions.${PROFILE}.extends=":workspace"`],
    ...[
      "-c",
      `permissions.${PROFILE}.network={enabled=true}`,
      "-c",
      `permissions.${PROFILE}.filesystem={${fs}}`,
    ],
  ];
}

export const SIGNED_OUT = "Codex isn't signed in. Run: codex login";

/** Codex didn't answer in time (a first-run download, a prompt of its own, a hang). */
class NotResponding extends Error {}

function spawnAppServer(l: Launch, args: string[], env: Record<string, string>): Io {
  const child = spawn(l.bin, [...l.prefix, ...baseArgs(l), ...args, "app-server"], {
    stdio: ["pipe", "pipe", "ignore"],
    env: { ...agentEnv(process.env, l.envDrop), ...env },
  });
  const rpc = createRpc({ stdin: child.stdin, stdout: child.stdout });
  child.on("error", () => child.stdout.destroy());
  child.on("exit", () => child.stdout.destroy());
  return { child, rpc };
}

async function initialize(rpc: Rpc): Promise<void> {
  await rpc.request("initialize", {
    clientInfo: { name: "ion", title: "ion", version: "0.0.0" },
    capabilities: null,
  });
  rpc.notify("initialized", {});
}

/** Starts Codex and runs `work`; stops Codex if it fails or takes longer than the launch allows. */
async function within<T>(l: Launch, io: Io, work: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new NotResponding("Codex didn't respond")), l.timeoutMs);
  });
  try {
    return await Promise.race([work(), timeout]);
  } catch (e) {
    io.child.kill();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const METHODS: Record<string, string> = {
  chatgpt: "ChatGPT",
  apiKey: "API key",
  amazonBedrock: "Amazon Bedrock",
};

/** Signed in or not, and how; the account's details (an email) are read past, never kept. */
async function authMethod(rpc: Rpc): Promise<string> {
  const r = (await rpc.request("account/read", { refreshToken: false })) as {
    account?: { type?: unknown } | null;
    requiresOpenaiAuth?: unknown;
  };
  if (!r.account && r.requiresOpenaiAuth !== false) throw new Error(SIGNED_OUT);
  return METHODS[String(r.account?.type)] ?? "Signed in";
}

// ---- ion's gate hook: trusted by hash, learned once per Codex and hook ------------------------------------

type HookEntry = {
  key: string;
  command: string;
  source: string;
  enabled: boolean;
  isManaged?: boolean;
  currentHash: string;
  trustStatus: string;
};
const trusted = new Map<string, HookTrust[]>();
/** Your own hooks ion turned off last time, by Codex and hook: the next start tries those first. */
const turnedOff = new Map<string, string[]>();

/** ion's commands: its gate, and its after-tool hook (Plan 24 Task 5). */
const ionCommands = () => [hookCommand(), hookCommand(process.execPath, AFTER_HOOK)];

/**
 * ion's hooks (its gate first, then its after-tool hook), and your own hooks that are on (your organization's managed
 * ones are left as they are).
 */
async function listHooks(rpc: Rpc, cwd: string): Promise<{ ion: HookEntry[]; yours: string[] }> {
  const r = (await rpc.request("hooks/list", { cwds: [cwd] })) as { data?: { hooks?: HookEntry[] }[] };
  const hooks = (r.data ?? []).flatMap((d) => d.hooks ?? []);
  const ion = hooks.filter((h) => h.source === "sessionFlags" && ionCommands().includes(h.command));
  const yours = hooks
    .filter((h) => h.enabled && !h.isManaged && h.source !== "sessionFlags")
    .map((h) => h.key);
  return { ion, yours };
}

/**
 * The gate's address (its key included) reaches ion's hook through the environment, but the commands Codex runs
 * inherit that environment too: seen live, `printenv ION_GATE_URL` printed it. It's blanked for them (`set`,
 * applied after Codex's shell snapshot; `exclude` alone didn't hide it), and hooks still get it.
 */
const HIDE_GATE = ["-c", 'shell_environment_policy.set.ION_GATE_URL=""'];

/**
 * The wait before starting Codex again when it didn't take ion's hook: none for the start that learns its trust, then
 * 0.5 s doubling with jitter, 2 s at most (the user, 2026-11-30: bounded retries with backoff and jitter).
 */
const gateWait = (attempt: number) =>
  attempt < 2 ? 0 : jitterDelay(attempt - 2, { baseMs: 500, capMs: 2000, minMs: 100 });

/** A hook Codex will run: trusted and on. */
const on = (h: HookEntry) => h.trustStatus === "trusted" && h.enabled;
/** Whether the last start with ion's gate has ion's after-tool hook running too (Codex trusted it). */
let afterOn = true;
/** Whether ion's after-tool hook ran in Codex's last start (plugins' after-tool hooks show "not on Codex" if not). */
export const afterHookOn = (): boolean => afterOn;

/**
 * Codex with ion's PreToolUse hook running (and its after-tool hook, when Codex trusts it) and your own hooks off. A hook runs only once its exact content is
 * trusted, so the first start asks Codex for the hook's hash (and which of your hooks are on) and starts again
 * trusting it, with yours off; later starts reuse both. Never runs without ion's hook.
 */
async function withGate(l: Launch, cwd: string, env: Record<string, string>, extra: string[]): Promise<Io> {
  const cacheKey = `${l.bin} ${l.prefix.join(" ")} ${hookCommand()}`;
  let off = turnedOff.get(cacheKey) ?? [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = gateWait(attempt);
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const args = [...hookArgs(trusted.get(cacheKey) ?? [], off), ...HIDE_GATE, ...extra];
    const io = spawnAppServer(l, args, env);
    const { ion, yours } = await within(l, io, async () => {
      await initialize(io.rpc);
      return listHooks(io.rpc, cwd);
    });
    const gate = ion.find((h) => h.command === hookCommand());
    const after = ion.find((h) => h.command !== hookCommand());
    // The after-tool hook is optional (Task 5 review, Minor 6): once trust was offered, the gate alone will do.
    if (gate && on(gate) && !yours.length && (!after || on(after) || attempt > 0)) {
      afterOn = !!after && on(after);
      return io;
    }
    io.child.kill();
    if (!gate) break;
    trusted.set(
      cacheKey,
      ion.map((h) => ({ key: h.key, hash: h.currentHash })),
    );
    off = [...new Set([...off, ...yours])];
    turnedOff.set(cacheKey, off);
  }
  throw new Error("Codex didn't accept ion's gate, so ion won't run it");
}

// ---- threads ------------------------------------------------------------------------------------------------

const EFFORT: Record<string, string> = { low: "low", medium: "medium", high: "high", max: "xhigh" };
export const effortOf = (e: StartOpts["effort"]) => (e ? EFFORT[e] : undefined);

/**
 * The run's MCP servers with their keys: sent over stdin in the thread's config, never in argv. Codex's own servers
 * (`off`) are each turned off: the thread's config merges into Codex's, so leaving them out wouldn't. One of ion's
 * named like one of Codex's own goes as `ion-<name>` beside it (the user, 2026-11-29: ion's wins; a same-name entry
 * merges into Codex's own, and ion's url over its stdio server refused the thread, live on codex-cli 0.153.2).
 */
function mcpConfig(servers: StartOpts["mcpServers"] = [], own: string[], off: string[]): ServersPlan {
  const of = (s: HttpMcpSpec) => ({ url: s.url, http_headers: s.headers });
  const keyOf = keysOf(
    servers.map((s) => s.name),
    own,
  );
  const renamed = Object.fromEntries(
    servers.filter((s) => keyOf(s.name) !== s.name).map((s) => [keyOf(s.name), s.name]),
  );
  const offs = off.map((n) => [n, { enabled: false }]);
  if (!servers.length && !offs.length) return { config: {}, renamed };
  return {
    config: { mcp_servers: Object.fromEntries([...servers.map((s) => [keyOf(s.name), of(s)]), ...offs]) },
    renamed,
  };
}

/**
 * Each of ion's servers' key in Codex: its name, else (one of Codex's own has it) `ion-<name>`, `ion-<name>-2`, …, the
 * first no server of Codex's own nor of ion's has (commit security review, 2026-11-29).
 */
function keysOf(ion: string[], own: string[]): (name: string) => string {
  const taken = new Set([...ion, ...own]);
  const keys = new Map<string, string>();
  for (const n of ion.filter((x) => own.includes(x))) {
    let i = 1;
    let k = `ion-${n}`;
    while (taken.has(k)) k = `ion-${n}-${++i}`;
    taken.add(k);
    keys.set(n, k);
  }
  return (n) => keys.get(n) ?? n;
}

/** The thread's servers, and ion's that go under another key there (that key → ion's name). */
type ServersPlan = { config: Record<string, unknown>; renamed: Record<string, string> };

/**
 * Codex's own servers and the ones turned off: all of them without its own tools; with them, only those named like
 * one of ion's (ion's wins, the user, 2026-11-29).
 */
function serversPlan(opts: StartOpts, config: Record<string, unknown>): ServersPlan {
  const own = Object.keys(config);
  const ion = [...(opts.mcpServers ?? []).map((s) => s.name), ...(opts.leaveOut?.servers ?? [])];
  const off = opts.ownTools ? own.filter((n) => reservedServer(ion, n, config[n])) : own;
  return mcpConfig(opts.mcpServers, own, off);
}

type CodexConfig = { mcp_servers?: unknown; model?: unknown };

/** Codex's own config for this folder (its config.toml, a project's); null when it can't say. */
async function readConfig(rpc: Rpc, cwd: string | undefined): Promise<CodexConfig | null> {
  const r = (await rpc.request("config/read", cwd ? { cwd } : {}).catch(() => null)) as {
    config?: CodexConfig;
  } | null;
  return r ? (r.config ?? {}) : null;
}

/**
 * The servers Codex would load itself for this folder (its config.toml, a project's). Codex has no switch that turns
 * them all off, so when it can't say (config/read fails), a chat doesn't start (task review, 2026-11-21: it quietly
 * ran with your own servers); ion's judge (bare, read-only) goes on with none named.
 */
function ownServers(config: CodexConfig | null, opts: StartOpts): Record<string, unknown> {
  // Codex brings its own: only a same-name one is turned off, so it may start without knowing them when ion gives
  // none (commit security review, 2026-11-29: else one of its own could shadow ion's).
  const gives = opts.mcpServers?.length || opts.leaveOut?.servers?.length;
  if (!config && !opts.bare && (!opts.ownTools || gives))
    throw new Error("ion couldn't turn off Codex's own servers");
  const servers = config?.mcp_servers;
  return servers && typeof servers === "object" ? (servers as Record<string, unknown>) : {};
}

// ---- models: only those this sign-in can use ---------------------------------------------------------------

type Listed = { id: string; displayName?: unknown; hidden?: unknown; isDefault?: unknown };

export const cantUse = (model: string) => `Codex can't use ${model} with this sign-in`;
export const modelUnavailable = (message: string) => /model_not_found|model is not supported/.test(message);
const unavailableModel = (message: string) => Object.assign(new Error(message), { code: "model_not_found" });

/** The models this sign-in can use (`model/list` answers per account; hidden ones too, they work). */
async function listModels(rpc: Rpc): Promise<Listed[]> {
  const r = (await rpc.request("model/list", { includeHidden: true, limit: 100 })) as {
    data?: { id?: unknown }[];
  };
  return (r.data ?? []).filter((m): m is Listed => typeof m.id === "string");
}

const listedHas = (listed: Listed[], model: unknown) => listed.some((m) => m.id === model);

/** What Codex uses with no model named: your config's when this sign-in can use it, else the one it marks default. */
function defaultOf(listed: Listed[], config: CodexConfig | null): string | null {
  if (listedHas(listed, config?.model)) return String(config!.model);
  return listed.find((m) => m.isDefault === true)?.id ?? null;
}

/**
 * The model a thread is opened with; undefined leaves it to Codex. Plan 20 builder, 2026-11-22: with none named,
 * Codex took your config.toml's model, which a ChatGPT sign-in couldn't use (model_not_found); ion names the
 * account's default then. A pick it can't use is refused before any turn. When Codex can't list, as asked.
 */
async function modelFor(rpc: Rpc, opts: StartOpts, config: CodexConfig | null): Promise<string | undefined> {
  const listed = await listModels(rpc).catch(() => null);
  if (!listed?.length) return opts.model ?? undefined;
  if (opts.model) {
    if (!listedHas(listed, opts.model)) throw unavailableModel(cantUse(opts.model));
    return opts.model;
  }
  if (config?.model === undefined || listedHas(listed, config.model)) return undefined;
  return defaultOf(listed, config) ?? undefined;
}

/**
 * Every thread asks before tools ("untrusted": only Codex's own read-only commands would skip it, and those still
 * go through the gate), its approvals come to ion ("user", not Codex's auto-reviewer), and writes stay in the
 * worktree. ion's judge (bare) gets a throwaway, read-only thread.
 */
/** ion's instructions, then plugins' context after them (Plan 24). */
function developer(opts: StartOpts, renamed: ServersPlan["renamed"]): { developerInstructions?: string } {
  // Codex wraps refusals in a PreToolUse diagnostic, including on resumed turns.
  const gate =
    opts.gate &&
    "A denied call did not run. Explain the effect on the user's task and the reason in your own words. Never quote hook diagnostics, internal verdicts or tool identifiers. Do not retry a refusal or switch accounts. Distinguish a local restriction from a service error.";
  let instructions = opts.instructions;
  for (const [alias, name] of Object.entries(renamed)) {
    instructions = instructions?.replaceAll(`mcp__${name}__`, () => `mcp__${alias}__`);
  }
  const text = [instructions, gate, opts.context].filter(Boolean).join("\n\n");
  return text ? { developerInstructions: text } : {};
}

function threadParams(opts: StartOpts, servers: ServersPlan): Record<string, unknown> {
  return {
    cwd: opts.cwd,
    ...(opts.model ? { model: opts.model } : {}),
    // In a run's sandbox the approval policy comes from config (sandboxArgs: GRANULAR); ion's gate judges every
    // command first either way.
    ...(sandboxedRun(opts) ? {} : { approvalPolicy: "untrusted" }),
    approvalsReviewer: "user",
    // In a run's sandbox, the permission profile (sandboxArgs) decides: a thread's own setting would replace it.
    ...(sandboxedRun(opts) ? {} : { sandbox: opts.bare ? "read-only" : "workspace-write" }),
    // Network on, as for ion's other agents: every command still goes through ion's gate and judge first, and
    // the gate's key is hidden from commands (HIDE_GATE); ion's MCP key is in the thread's config, not the env.
    config: {
      ...servers.config,
      ...(sandboxedRun(opts) ? {} : { sandbox_workspace_write: { network_access: true } }),
      // No web (ion's dream): its own web search off, by the newer key and the older one.
      ...(opts.noWeb ? { web_search: "disabled", tools: { web_search: false } } : {}),
    },
    ...developer(opts, servers.renamed),
    ...(opts.bare ? { ephemeral: true } : {}),
  };
}

const sandboxedRun = (opts: StartOpts) => !opts.bare && !!opts.sandbox && opts.sandbox.kind !== "none";

function threadError(e: unknown, resuming: boolean, model?: string): unknown {
  if (!(e instanceof RpcError)) return e;
  if (modelUnavailable(e.message)) return unavailableModel(model ? cantUse(model) : e.message);
  return resuming ? new ResumeFailed("Codex couldn't continue this chat's thread") : e;
}

async function openThread(
  rpc: Rpc,
  opts: StartOpts,
): Promise<{ threadId: string; model: string; renamed: Record<string, string> }> {
  const config = await readConfig(rpc, opts.cwd);
  const model = await modelFor(rpc, opts, config);
  const servers = serversPlan(opts, ownServers(config, opts));
  opts.gate?.onRename?.(servers.renamed);
  const params = threadParams({ ...opts, model: model ?? null }, servers);
  let r: { thread?: { id?: unknown }; model?: unknown };
  try {
    r = (await (opts.resume
      ? rpc.request("thread/resume", { ...params, threadId: opts.resume, excludeTurns: true })
      : rpc.request("thread/start", params))) as typeof r;
  } catch (e) {
    throw threadError(e, !!opts.resume, model);
  }
  return {
    threadId: String(r.thread?.id),
    model: typeof r.model === "string" ? r.model : (model ?? "default"),
    renamed: servers.renamed,
  };
}

/**
 * The run's plugin folder's skills as an extra skill root, for this app-server only (Plan 24; `skills/extraRoots/set`,
 * Codex 0.153.2): nothing is written to Codex's config. Set before the thread opens; ion's own turns pass none.
 */
async function skillRoots(rpc: Rpc, opts: StartOpts): Promise<void> {
  if (!opts.pluginDir || opts.bare) return;
  await rpc.request("skills/extraRoots/set", { extraRoots: [join(opts.pluginDir, "skills")] });
}

/**
 * Codex's own skills left out of this app-server (the user, 2026-11-29: ion's wins on a shared name), by path in its
 * skills.config, which adds to yours (checked on codex-cli 0.153.2). Paths only: nothing secret on the command line.
 */
function leaveOutArgs(opts: StartOpts): string[] {
  const skills = opts.bare ? [] : (opts.leaveOut?.skills ?? []);
  if (!skills.length) return [];
  const entries = skills.map((d) => `{path=${JSON.stringify(join(d, "SKILL.md"))},enabled=false}`);
  return ["-c", `skills.config=[${entries.join(",")}]`];
}

/** Starts Codex's app-server in the chat's folder (with ion's gate when the run has one) and opens a thread. */
export async function connect(l0: Launch, opts: StartOpts): Promise<Connection> {
  const l: Launch = {
    ...l0,
    ...(opts.envDrop ? { envDrop: opts.envDrop } : {}),
    ...(opts.ownTools ? { ownTools: true } : {}),
    ...(opts.sandbox && !opts.bare ? { sandbox: opts.sandbox } : {}),
  };
  const env: Record<string, string> = { ...opts.env, ...(opts.gate ? { ION_GATE_URL: opts.gate.url } : {}) };
  const extra = leaveOutArgs(opts);
  const io = opts.gate ? await withGate(l, opts.cwd, env, extra) : spawnAppServer(l, extra, env);
  return within(l, io, async () => {
    if (!opts.gate) await initialize(io.rpc);
    await skillRoots(io.rpc, opts);
    const method = await authMethod(io.rpc);
    return { ...io, ...(await openThread(io.rpc, opts)), authMethod: method };
  });
}

/**
 * Codex's models for this sign-in (`model/list`, hidden ones left out), from an app-server started without a thread;
 * the default is the one a chat with no pick gets (modelFor).
 */
export async function probeModels(l: Launch): Promise<Catalog> {
  const io = spawnAppServer(l, [], {});
  try {
    return await within(l, io, async () => {
      await initialize(io.rpc);
      const listed = await listModels(io.rpc);
      const shown = listed.filter((m) => m.hidden !== true);
      const models = shown.map((m) => ({ id: m.id, label: String(m.displayName ?? m.id) }));
      const def = defaultOf(listed, await readConfig(io.rpc, undefined));
      return { models, defaultModel: def && listedHas(shown, def) ? def : null };
    });
  } finally {
    io.child.kill();
  }
}

const PLAN_NAMES = new Map([
  ["free", "Free"],
  ["go", "Go"],
  ["plus", "Plus"],
  ["pro", "Pro"],
  ["prolite", "Pro Lite"],
  ["team", "Team"],
  ["business", "Business"],
  ["enterprise", "Enterprise"],
  ["edu", "Edu"],
]);

/** The account RPCs run without creating a thread, loading its tools, or sending a turn. */
export async function readCodexUsage(l: Launch, signal: AbortSignal): Promise<UsageReading | null> {
  if (signal.aborted) return null;
  const io = spawnAppServer(l, [], {});
  try {
    addAbortSignal(signal, io.child.stdin);
    return await within(l, io, () => readAccountUsage(io.rpc));
  } catch {
    return null;
  } finally {
    io.child.stdin.destroy();
    io.child.kill("SIGKILL");
  }
}

async function readAccountUsage(rpc: Rpc): Promise<UsageReading | null> {
  await initialize(rpc);
  const response = (await rpc.request("account/read", { refreshToken: false })) as {
    account?: { type?: unknown; planType?: string };
  };
  const account = response?.account;
  if (account?.type === "apiKey" || account?.type === "amazonBedrock") return { windows: [], billing: "api" };
  if (account?.type !== "chatgpt") return null;
  const result = (await rpc.request("account/rateLimits/read", {})) as {
    rateLimits?: { rateLimitReachedType?: unknown; planType?: string };
  };
  const snapshot = result?.rateLimits;
  if (!snapshot) return null;
  const windows = accountWindows(snapshot);
  const plan = PLAN_NAMES.get(account.planType ?? snapshot.planType ?? "");
  const limitedUntil = windows
    .filter((w) => w.status === "limited")
    .flatMap((w) => w.resetsAt ?? [])
    .sort()
    .at(-1);
  return {
    billing: plan === "Free" ? "free" : "subscription",
    windows,
    ...(plan ? { plan } : {}),
    ...(limitedUntil ? { limitedUntil } : {}),
  };
}

function accountWindows(snapshot: { rateLimitReachedType?: unknown }): UsageWindow[] {
  return (windowsOf(snapshot) ?? []).map((w) => {
    if (w.usedPercent === 0) return { ...w, resetsAt: null };
    // A credit or workspace spend limit does not identify a time window.
    if (snapshot.rateLimitReachedType === "rate_limit_reached" && w.usedPercent === 100)
      return { ...w, status: "limited" };
    return w;
  });
}
