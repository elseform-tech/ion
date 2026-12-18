import { join } from "node:path";
import {
  ALLOWED_SERVICES,
  type EnvDrop,
  type HttpMcpSpec,
  ION_SERVER,
  type SandboxAllow,
} from "@ion/adapter-kit";
import { EV } from "@ion/schema";
import type { HarnessEntry } from "../adapters/registry.js";
import type { EventStore } from "../store/index.js";
import { type LocalUpstream, type Upstream, upstreamOf } from "../gateway/index.js";
import { decideBlocked, reportPaths, type SandboxReport, watchTag } from "../needs/blocked-watch.js";
import type { Outside } from "../needs/outside.js";
import type { BridgeReport, OutsideServer } from "../workspace/bridge-outside.js";
import { bridgesFor, type RunBridges, type StdioSpec, type Why } from "../workspace/mcp-bridge.js";
import { type RunAgent, type RunServers, SECRET_MIN } from "../tools/run-servers.js";
import { MCP_GROUPS } from "../workspace/server-groups.js";
import { ionInstructions } from "./instructions.js";
import { serverSandbox } from "./sandbox.js";

/** Each line about a server the chat goes without, unless the chat already says it. */
function sayOnce(
  store: EventStore,
  l: { chatId: string; runId: string },
  lines: { id: string; text: string }[],
) {
  const said = store.read({ chatId: l.chatId, types: [EV.toolSkipped] }).map((e) => JSON.stringify(e.data));
  for (const data of lines)
    if (!said.includes(JSON.stringify(data)))
      store.append({ chatId: l.chatId, runId: l.runId, origin: "daemon", type: EV.toolSkipped, data });
}

/**
 * Your servers for a run's agent. One it goes without (needs a key or a sign-in, can't be reached, or the agent
 * doesn't take its kind) is said once in the chat, and never fails the run; nor does ion failing to read them.
 */
export async function yourServers(
  store: EventStore,
  servers: ((agent: RunAgent) => Promise<RunServers>) | undefined,
  l: { h: HarnessEntry; chatId: string; runId: string; noIonTools?: true },
): Promise<Omit<RunServers, "skipped">> {
  // "Use ion's tools" off (the user, 2026-11-29): none of yours, nor plugins' servers.
  if (!servers || l.noIonTools) return { specs: [], secrets: [], fresh: {}, refs: [] };
  const r = await servers({ label: l.h.label, takes: l.h.adapter.mcpTransports }).catch((e: Error) => {
    console.warn(`mcp: a run's servers couldn't be read: ${e.name}`);
    return { specs: [], skipped: [], secrets: [], fresh: {}, refs: [] };
  });
  sayOnce(store, l, r.skipped);
  return { specs: r.specs, secrets: r.secrets, fresh: r.fresh, refs: r.refs };
}

/**
 * What a run's agent is given for your servers, and what ion's gateway serves for each: every one becomes ion's own
 * URL for it (`<ion's MCP URL>/s/<name>`) with only the run's key, so no key, token, command or env of yours reaches
 * the agent. A remote one is forwarded to; a local (stdio) one ion starts itself for the run (`local`, to bridge).
 * Without ion's server (no key), yours are left out.
 */
export function throughIon(
  yours: Omit<RunServers, "skipped">,
  ion: { url: string; key: string } | null,
): {
  servers: HttpMcpSpec[];
  upstreams: Map<string, Served>;
  local: StdioSpec[];
  viaIon: string[];
  envDrop: EnvDrop;
} {
  const upstreams = new Map<string, Served>();
  const local: StdioSpec[] = [];
  const specs: HttpMcpSpec[] = [];
  for (const s of ion ? yours.specs : []) {
    if (s.transport === "stdio") local.push(s);
    else upstreams.set(s.name, upstreamOf(s, yours.fresh[s.name]));
    const url = `${ion?.url}/s/${encodeURIComponent(s.name)}`;
    specs.push({ name: s.name, transport: "http", url, headers: { Authorization: `Bearer ${ion?.key}` } });
  }
  // The agent's process inherits none of your keys: no name mcp.json uses, no value of the run's keys.
  const envDrop = { names: yours.refs, values: yours.secrets };
  const viaIon = specs.map((s) => s.name);
  return { servers: specs, upstreams, local, viaIon, envDrop };
}

/** Under ion's data folder: each run's empty folder its local servers start in (`mcp-run/<runId>`). */
export const MCP_RUN = "mcp-run";

/** What ion's gateway serves for a run, by name: a remote server it forwards to, or a local one it runs. */
export type Served = Upstream | LocalUpstream;

/** What a run is given for your servers (its agent's specs, what ion serves, the env its agent doesn't inherit). */
export type Given = Omit<ReturnType<typeof throughIon>, "local"> & { bridges: RunBridges };

/**
 * Your servers for a run, through ion: the agent gets ion's URLs; ion's gateway serves each. A local one starts on
 * the agent's first request to it, in the run's own empty folder ion owns (`mcp-run/<runId>`, never the worktree:
 * the agent could plant code there; `${ION_WORKTREE}` names the worktree); one that fails to start or stops is
 * said once in the chat, and the run goes on.
 */
export function givenToRun(
  store: EventStore,
  l: { chatId: string; runId: string; cwd: string; projectId?: string },
  yours: Omit<RunServers, "skipped">,
  o: {
    ion: { url: string; key: string } | null;
    redact: Redact;
    dataDir: string;
    configFile?: string;
    /** Linux: asks when the sandbox blocks a server; what you let out (the user, 2026-11-29). */
    outside?: Pick<Outside, "allowed" | "used" | "blocked" | "onAllow">;
    /** macOS: what the OS says the sandbox blocked, decided by whoever approved the call (the user, 2026-11-29). */
    report?: SandboxReport;
  },
): Given {
  const { local, ...given } = throughIon(yours, o.ion);
  const out = o.outside;
  const report = o.report ? bridgeReport(o.report, l) : undefined;
  const bridges = bridgesFor(local, {
    ...(out
      ? {
          outside: {
            allowed: (t) => out.allowed(inProject(t, l), l.chatId),
            used: (k) => out.used(inProject({ key: k }, l).key, l.chatId),
            blocked: (t) => void out.blocked(inProject(t, l), l).catch(() => {}),
          },
        }
      : {}),
    ...(report ? { report } : {}),
    folder: join(o.dataDir, MCP_RUN, l.runId),
    worktree: l.cwd,
    stopped: (name, why) => sayOnce(store, l, [{ id: name, text: `${name} ${GONE[why]}` }]),
    redact: o.redact,
    groups: join(o.dataDir, MCP_GROUPS),
    ...sandboxOf(o),
  });
  for (const s of local) given.upstreams.set(s.name, bridges.get(s.name) as LocalUpstream);
  // You let one out (or took it back) while the run goes on: this chat's starts again on its next request (not other
  // chats'); a project's Always taken back (`*`), every chat's (commit security review, 2026-11-29).
  const retry = (key: string, chatId: string) =>
    (chatId === l.chatId || chatId === "*") &&
    bridges.retry(key.replace(/@[^@]*$/, "").replace(/#none$/, ""));
  const off = out && local.length ? out.onAllow(retry) : () => {};
  const offAsks = o.report && local.length ? o.report.asks.onAllow(retry) : () => {};
  const close = async () => {
    off();
    offAsks();
    await bridges.close();
  };
  return { ...given, bridges: { ...bridges, close } };
}

/** What a run's servers take of ion's run context: its folders, and how its sandbox's blocks are decided. */
export const serversCtx = (c: {
  dataDir: string;
  configFile?: string;
  outside?: Parameters<typeof givenToRun>[3]["outside"];
  report?: SandboxReport;
}) => ({
  dataDir: c.dataDir,
  ...(c.configFile ? { configFile: c.configFile } : {}),
  ...(c.outside ? { outside: c.outside } : {}),
  ...(c.report ? { report: c.report } : {}),
});

/**
 * macOS: a run's servers' sandbox, reported (the user, 2026-11-29): each one's tag in this chat, what's allowed it, and
 * what's blocked while it runs decided by whoever approved the call it was on (Auto's judge, or Full), else asked.
 */
function bridgeReport(
  r: SandboxReport,
  l: { chatId: string; runId: string; projectId?: string },
): BridgeReport {
  const thingOf = (t: OutsideServer) => {
    const p = inProject(t, l);
    return {
      key: p.key,
      hash: p.hash,
      name: p.name,
      kind: "server" as const,
      ...(p.onceOnly ? { onceOnly: p.onceOnly } : {}),
    };
  };
  return {
    paths: async (t) => withLookup(await reportPaths(r, thingOf(t), l.chatId, l.chatId)),
    watch: (t, tag, call) =>
      watchTag(r.denials, tag, (ds) => {
        const now = call();
        void decideBlocked(r, thingOf(t), ds, { ...l, ...(now ? { call: now } : {}) });
      }),
  };
}

/**
 * A server's start with LaunchServices' lookup already allowed (sandbox eval on Grok, 2026-11-29: Playwright's first
 * start looked it up, ion allowed it for the chat at once (it's benign) and restarted the server, and Grok, which meets
 * a chat's servers only once, at its start, lost the handshake: no browser tools in any fresh chat). It is always
 * allowed anyway; allowed from the start, the browser is told so at once and nothing restarts.
 */
export function withLookup<T extends { allow: SandboxAllow[] }>(p: T): T {
  const has = p.allow.some((a) => a.op === "mach" && ALLOWED_SERVICES.includes(a.target));
  return has
    ? p
    : { ...p, allow: [...p.allow, ...ALLOWED_SERVICES.map((target) => ({ op: "mach" as const, target }))] };
}

/**
 * A server as ion asks about it in this chat's project (security review, 2026-11-29: an Always is for one project); a
 * plugin's too, its part's key tied to its hash (coordinator's review, 2026-11-29: nothing is global).
 */
export function inProject<T extends { key: string }>(t: T, l: { projectId?: string }): T {
  return /^(server|plugin):/.test(t.key) ? { ...t, key: `${t.key}@${l.projectId ?? "-"}` } : t;
}

/** Local servers run in the OS sandbox, away from ion's folders (when ion knows its config's folder). */
const sandboxOf = (o: { dataDir: string; configFile?: string }) => {
  const sandbox = o.configFile ? serverSandbox({ dataDir: o.dataDir, configFile: o.configFile }) : undefined;
  return sandbox ? { sandbox } : {};
};

const GONE: Record<Why, string> = {
  start: "couldn't start, so this chat goes on without it.",
  crash: "stopped, so this chat goes on without it.",
  noisy: "sent too much, so ion stopped it.",
};

export type Redact = <T>(data: T) => T;

const MASK = "•••";

/**
 * Replaces each of a run's keys and tokens (8+ chars; as written, and as JSON escapes it inside a tool's input) in
 * every text of an event's data with •••. Longest first, so a token inside its "Bearer …" header goes whole.
 */
export function redactor(values: (string | undefined)[]): Redact {
  const forms = values
    .filter((v): v is string => !!v && v.length >= SECRET_MIN)
    .flatMap((v) => [v, JSON.stringify(v).slice(1, -1)]);
  const all = [...new Set(forms)].sort((a, b) => b.length - a.length);
  const text = (t: string) => all.reduce((acc, v) => (acc.includes(v) ? acc.split(v).join(MASK) : acc), t);
  const walk = (x: unknown): unknown => {
    if (typeof x === "string") return text(x);
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object")
      return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v)]));
    return x;
  };
  return <T>(data: T) => (all.length ? (walk(data) as T) : data);
}

/**
 * A run's MCP servers: ion's own first (with the run's key) and its instructions, then yours; and what the agent's
 * process may not inherit (your keys). `ion.index`: the session's first message starts with ion's memory index;
 * `ion.memory`: false when the run's memory is off.
 */
export function runMcp(
  ion: { url: string; key: string; index?: boolean; memory?: boolean } | null,
  yours: HttpMcpSpec[] = [],
  envDrop?: EnvDrop,
  reserved: string[] = [],
): { mcpServers?: HttpMcpSpec[]; instructions?: string; envDrop?: EnvDrop } {
  const own: HttpMcpSpec[] = ion
    ? [{ name: ION_SERVER, transport: "http", url: ion.url, headers: { Authorization: `Bearer ${ion.key}` } }]
    : [];
  const all = [...own, ...yours];
  return {
    ...(all.length ? { mcpServers: all } : {}),
    ...(ion
      ? {
          instructions: ionInstructions({
            githubReserved: reserved.includes("github"),
            github: yours.some((s) => s.name === "github"),
            index: !!ion.index,
            memory: ion.memory !== false,
          }),
        }
      : {}),
    ...(envDrop ? { envDrop } : {}),
  };
}
