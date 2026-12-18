import type { GateCall } from "@ion/adapter-kit";
import { stopWarmAgents } from "../adapters/registry.js";
import { loadUserConfig, migrateUserConfig } from "@ion/config";
import { agentsHome, dropInheritedMarkers } from "../env.js";
import { createServer, type IncomingMessage, type RequestListener } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { runsView } from "../views/runs.js";
import { createAuth } from "./auth.js";
import { updateRestart } from "./update-restart.js";
import { wsAccess } from "./run-calls.js";
import { connectionsOf } from "./connections.js";
import { bindConnections } from "./connection.js";
import { yourToolsOf } from "./tools.js";
import { NeedsService } from "../needs/index.js";
import { RunManager } from "../runs/manager.js";
import { ionDenied, machineSandbox, startSandbox } from "../runs/sandbox.js";
import { pluginHooks } from "../hooks/events.js";
import { startHooks } from "../hooks/start.js";
import { configVersion, createAccess, harnessRunner, ionDirsOf } from "../access/index.js";
import { startOwnAgents } from "../access/runner.js";
import { type AgentsNow, judgeOn, type Passed } from "../access/judge-agents.js";
import { ionAgents, ownModels } from "./own-models.js";
import { theirRulesOf } from "../access/agent-rules.js";
import { UnsureLog } from "../access/unsure.js";
import type { Decisions } from "../decisions/index.js";
import type { Blocked } from "../decisions/blocked.js";
import type { AskingRun } from "../runs/approvals.js";
import { createGateHandler } from "../gate/index.js";
import { agentChecking, checksBeside, checksGate } from "./agent-checks.js";
import { createGrants, createMcpHandler, type Grants, type RunScope } from "../mcp/index.js";
import { createGateway } from "../gateway/index.js";
import { Ions } from "../ions/service.js";
import type { Confirm } from "../ions/confirms.js";
import { IonTurns } from "../ions/turn.js";
import { Subagents } from "../subagents/index.js";
import { IonServers } from "../ions/servers.js";
import { ownServerNames, pickSource } from "./tools-picks.js";
import { IonQuestions } from "../ions/questions.js";
import { createSame } from "../ions/same.js";
import { type Ctx, diffOfChat, handlers, harnessInfos, stopSignIns, useAgentsHome } from "./commands.js";
import { routed, usageNow } from "./routing.js";
import { liveUsageOf } from "./live-usage.js";
import type { EffortLevel } from "@ion/schema";
import { PromptQueue } from "../queue/index.js";
import { Dreams, dreamThink } from "../scheduler/index.js";
import { recoverRoutineChanges } from "../scheduler/routine-undo.js";
import { Suggestions } from "../ions/suggestions.js";
import { TodoOffers } from "../ions/todo-offers.js";
import { chatsView } from "../views/chats.js";
import { addRoutineTo, routinesOf } from "./routines.js";
import { Notifier } from "../notify/index.js";
import type { Secrets } from "../secrets/index.js";
import type { OAuth } from "../secrets/oauth.js";
import type { Tools } from "../tools/index.js";
import type { Net } from "../secrets/oauth-net.js";
import type { Skills } from "../skills/index.js";
import { openStore } from "./open-store.js";
import { answersOf, followAsk } from "./answers.js";
import { showQuestionOf } from "../ions/answer.js";
import type { Recoveries } from "../runs/recover.js";
import type { MemoryFiles } from "../memory/index.js";
import type { RunAt } from "../needs/blocked-watch.js";
import { Outside } from "../needs/outside.js";
import { sandboxDecisions } from "../runs/sandbox-report.js";

/** The scope of a run that ion asks you about. */
const runScopeOf = (r: AskingRun): RunScope => ({
  kind: "run",
  projectId: r.projectId,
  chatId: r.chatId,
  runId: r.runId,
});

export const VERSION = "0.0.0";
const MAX_MESSAGE_BYTES = 1024 * 1024;
/** What a stalled chat is sent when you resume it from ion chief's suggestion. */
const RESUME = "Pick up where you left off.";

type ServerOpts = {
  dataDir: string;
  configFile: string;
  port?: number;
  liveUsage?: boolean;
  requestUpdateRestart?: () => void;
  /** Where keys and tokens are kept: the OS keychain unless given (tests keep them in memory). */
  secrets?: Secrets;
  /** How ion reaches remote servers to sign in (tests: nothing leaves the computer). */
  net?: Net;
  /** Where your agents' skills are looked for: your home folder unless given (tests). */
  home?: string;
};

/**
 * Where your agents' configs are, read once before ION_AGENTS_HOME is dropped (security review, 2026-11-22); then the
 * per-run variables go (idempotent: embedders and tests start the server without main()).
 */
function withAgentsHome<T extends ServerOpts>(given: T): T & { home: string } {
  const opts = { ...given, home: given.home ?? agentsHome() };
  useAgentsHome(opts.home);
  dropInheritedMarkers();
  return opts;
}

/**
 * The plugins' subagents for any chat run (Plan 27): on the calling run's agent, gated at ion's gate. None without
 * ion's data folder (their runs' own folders are there).
 */
const subagentsOf = (ctx: Ctx, gateUrl: () => string): Subagents | undefined =>
  ctx.dataDir
    ? new Subagents({
        ...{ plugins: ctx.plugins, grants: ctx.grants, store: ctx.store, sandbox: machineSandbox() },
        ...{ dataDir: ctx.dataDir, configFile: ctx.configFile, gateUrl },
        caller: (runId) => ctx.runs.callerOf(runId),
      })
    : undefined;

function backgroundLoops(ctx: Ctx, opts: ServerOpts & { home: string }, connected: () => boolean) {
  const { db, memory } = ctx;
  const unwatch = memory.watch();
  const notifier = new Notifier({ ...ctx, writeBriefing: (facts) => ctx.ions.writeBriefing(facts) });
  const stopNotifier = notifier.start();
  ctx.runs.closeUnfinishedRuns(runsView.rows(db));
  const stops = [ctx.routines.start(), ctx.suggestions.start(), ctx.dreams!.start(), stopNotifier, unwatch];
  if (opts.liveUsage) stops.push(liveUsageOf(ctx, opts.home, connected));
  return stops;
}

export async function startServer(
  given: ServerOpts,
): Promise<{ port: number; token: string; oauth: OAuth; grants: Grants; close(): Promise<void> }> {
  const opts = withAgentsHome(given);
  let port = 0;
  const base = () => `http://127.0.0.1:${port}`;
  const { ctx, turns, stopSandbox } = openState(opts, base);
  recoverRoutineChanges(ctx);
  const auth = createAuth();
  const who = wsAccess(auth, ctx.grants);
  const http = httpServer(ctx, turns, base, updateRestart(auth, ctx.runs, turns, opts.requestUpdateRestart));
  const wss = new WebSocketServer({
    server: http,
    maxPayload: MAX_MESSAGE_BYTES,
    // Refuse at the handshake, so unauthenticated peers never reach frame parsing. A run's key: ion's tool commands.
    verifyClient: ({ req }: { req: IncomingMessage }) => who.verify(req),
    handleProtocols: (protocols) => (protocols.has("ion") ? "ion" : false),
  });
  wss.on("error", () => {});
  http.on("error", () => {});
  await new Promise<void>((r) => http.listen(opts.port ?? 0, "127.0.0.1", r));
  const connected = bindConnections(wss, ctx, who);
  // A hand-edited setting that fell back to its default, or an older file that moved: said once in the daemon's log
  // (a moved file is saved, so it isn't said again; PR #36 final review, 2026-11-24).
  const { warning } = migrateUserConfig(opts.configFile);
  if (warning) console.warn(warning);

  const addr = http.address();
  port = typeof addr === "object" && addr ? addr.port : 0;
  // Only now that ion listens (its tools have a port): the ions watch their threads end, notifications and ion
  // chief's daily briefing start (a run ion's own restart ends isn't told as a failure), and runs a crash left
  // unfinished end (their ions report them). Then what starts runs: routines on their schedule (one missed while
  // ion was stopped goes now), ion chief's suggestions (now, then hourly), and answers still waiting.
  ctx.ions.watch();
  const stops = backgroundLoops(ctx, opts, connected);
  // Your answers still waiting go in first; then what you queued while ion was stopped, to each chat or ion that
  // isn't working.
  void ctx.decisions
    .resume()
    .catch(() => {})
    .then(() => ctx.queue.resume());
  return {
    port,
    token: auth.token,
    oauth: ctx.oauth,
    grants: ctx.grants,
    close: async () => {
      for (const stop of stops) stop();
      await stopWork(ctx, turns).finally(stopSandbox);
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((r) => wss.close(() => r()));
      http.closeAllConnections();
      await new Promise<void>((r) => http.close(() => r()));
      ctx.db.close();
    },
  };
}

/**
 * One port: the WebSocket API (upgrades), ion's MCP server at /mcp and the gate at /gate/<key>, both for runs and
 * ions' turns (with their own keys), and ion's gateway to your remote MCP servers at /mcp/s/<name> (runs only).
 */
function httpServer(ctx: Ctx, turns: IonTurns, base: () => string, restart: RequestListener) {
  const { store, db, grants, decisions, configFile, memory, plugins } = ctx;
  // The plugins' subagents through ion's `subagent` tool (Plan 27): on the calling chat run's agent, reading only.
  ctx.subagents = subagentsOf(ctx, () => `${base()}/gate`);
  // An ion's turn starts threads with its start_thread tool.
  const mcp = createMcpHandler({
    // ion's key adds a hook ion proposed, once you click Add (Plan 24 Task 6).
    ...{ store, db, grants, decisions, configFile, memory, plugins, subagents: ctx.subagents },
    ...{ sign: ctx.tools.sign, startThread: turns.startThread, verifyProject: ctx.ions.verifyFromProject },
    holdRoutine: (projectId, id) => ctx.routines.hold(projectId, id),
    checkRoutineBrief: ctx.ions.checkRoutineBrief.bind(ctx.ions),
    usage: () => usageNow({ db, configFile }, harnessInfos.cached()),
    showQuestion: showQuestionOf(ctx),
    agent: (id: string) => harnessInfos.one(id),
    // "From now on …" and a chat on an agent you avoid wait for your click in the ion's thread.
    confirm: (ionId: string, c: Confirm) => void ctx.ions.confirms.ask(ionId, c),
    // ion's own tools tell an ion your connections and skills by name; it never gets them itself.
    yourTools: yourToolsOf(ctx),
  });
  const gate = createGateHandler({
    grants,
    // A subagent's run (Plan 27) reports its calls here too: it may only read.
    decide: (s, p) =>
      ctx.subagents?.owns(s.runId) ? ctx.subagents.gate(s.runId, p) : ctx.runs.gate(s.runId, p),
    after: (s, p, o) => ctx.runs.after(s.runId, p, o),
    // An ion's turn reports its tool calls here too: it may only read.
    ion: checksGate(ctx.agentChecks, (scope, payload) => turns.gate(scope, payload)),
  });
  // Your remote MCP servers, through ion: each run's agent reaches only the ones given to it, with its own key.
  const gateway = createGateway({
    grants,
    upstream: (runId, name) => ctx.runs.upstream(runId, name),
    gate: (runId, call) => ctx.runs.gateMcp(runId, call),
    // An ion's turn reaches your servers too, with its turn's key: only what reads (ion's gate for ions).
    ...(ctx.ionServers
      ? {
          ion: {
            upstream: (turnId: string, name: string) => ctx.ionServers!.upstream(turnId, name),
            gate: (turnId: string, call: GateCall) => turns.gateMcp(turnId, call),
          },
        }
      : {}),
  });
  ctx.runs.onEnded(() => gateway.closeEnded());
  return createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    if (path === "/desktop/update-restart") restart(req, res);
    else if (path.startsWith("/mcp/s/")) void gateway.handle(req, res).catch(() => res.destroy());
    else if (path === "/mcp") void mcp(req, res).catch(() => res.destroy());
    else if (path.startsWith("/gate/")) void gate(req, res).catch(() => res.destroy());
    else res.writeHead(404).end();
  });
}

/**
 * Auto: rules, then a judge on its own model ([access] judge). Your secrets and ion's own files (and a custom Grok folder,
 * where ion's gate hook lives; ~/.grok is covered by name) are always denied; the judge weighs your decisions.
 */
function autoAccess(
  opts: { dataDir: string; configFile: string; now: AgentsNow; passed: Passed },
  quick: ReturnType<typeof harnessRunner>,
  late: { decisions?: Decisions },
  unsure: UnsureLog,
) {
  return createAccess({
    judge: judgeOn(opts, quick),
    // Unsure often on one kind of action: said once in the log (and `ion status`), so a rule can be added.
    onUnsure: (req) => {
      const note = unsure.add(req);
      if (note) console.warn(note);
    },
    home: homedir(),
    ionDirs: ionDirsOf(opts),
    decisionsFor: (projectId, chatId) => late.decisions?.forJudge(projectId, chatId) ?? [],
    // A judged answer is reused in its chat only until your config changes.
    rulesVersion: () => configVersion(opts.configFile),
  });
}

/**
 * ion chief's suggestions: a routine is added the way you'd add it; a stalled chat gets its follow-up through the
 * normal ask, on the chat's own agent.
 */
function chiefSuggestions(c: Pick<Ctx, "store" | "db" | "configFile" | "runs" | "routines" | "memory">) {
  const base = { store: c.store, db: c.db, configFile: c.configFile };
  const changed = async (chatId: string) => (await diffOfChat(c, chatId)).files.map((f) => f.path);
  return new Suggestions({
    ...base,
    // "Mark done?" when a chat's finished work matches an open to-do.
    todos: new TodoOffers({ ...base, memory: c.memory, changed }),
    changes: async (chatId) => (await changed(chatId)).length,
    addRoutine: (projectId, r) => void addRoutineTo(c, projectId, r),
    resume: async (chatId) => {
      const harness = chatsView.session(c.db, chatId)?.harness ?? null;
      await c.runs.ask(followAsk(chatId, { harness, text: RESUME }), { resume: true });
    },
  });
}

/**
 * ion chief and the project ions: each message a turn of the ion's own agent session (IonTurns) with ion's tools
 * (MCP) and a gate that only lets it read. They watch their threads end once ion listens (startServer).
 */
function startIons(
  d: Omit<ConstructorParameters<typeof Ions>[0], "agents" | "turns"> & {
    dataDir: string;
    grants: Grants;
    base: () => string;
    ionServers: IonServers;
    memory: MemoryFiles;
    recoveries: Recoveries;
  },
): { ions: Ions; turns: IonTurns; dreams: Dreams } {
  const { dataDir, grants, base, ionServers, memory, recoveries, ...deps } = d;
  const ag = ionAgents();
  // Turns start threads through the ions, and the ions think through turns: the ions are made just below.
  const late: { ions?: Ions } = {};
  const turns = new IonTurns({
    ...{ store: d.store, db: d.db, configFile: d.configFile, dataDir, grants, memory, ...ag },
    mcpUrl: () => `${base()}/mcp`,
    gateUrl: () => `${base()}/gate`,
    servers: ionServers,
    startThread: (projectId, brief, turn, picks) =>
      late.ions
        ? late.ions.startThread(projectId, brief, turn, picks)
        : Promise.resolve({ why: "ion is starting" }),
  });
  // Pick by usage, when it's on: a thread's agent by fit, your order, headroom and cost (the project's own is its fit).
  const route = async (projectId: string, o: { effort?: EffortLevel; text?: string }) =>
    (await routed(d, ag.agents, { projectId, ...o, thread: true })) ?? {
      why: "No agent is available for this chat",
    };
  const ions = new Ions({ ...deps, turns, agents: ag.agents, agent: ag.agent, route });
  late.ions = ions;
  // A thread that broke with nothing left to go on with: its ion says how it ended (Plan 26 Task 3g).
  recoveries.onGaveUp((chatId, status) => ions.reportEnd(chatId, status));
  // A message ion stopped before answering is answered now, so no ion chat shows "Thinking" forever.
  ions.answerUnanswered();
  // ion's dream: it tidies memory overnight, as one of ion's turns (Settings → Memory).
  return { ions, turns, dreams: new Dreams({ ...d, memory, think: dreamThink(turns) }) };
}

/**
 * Your queued messages: a chat's goes out as ask does (the chat's own agent when none was picked), an ion's as your
 * message to it; each when the chat's run or the ion's turn ends.
 */
function promptQueue(c: Omit<Ctx, "queue">): PromptQueue {
  const { runs, ions } = c;
  const late: { ctx?: Ctx } = {};
  const queue = new PromptQueue({
    ...{ store: c.store, db: c.db, ions },
    chats: {
      ask: (a) => handlers.ask(a, late.ctx!),
      busy: (chatId) => runs.busy(chatId),
      stop: (chatId) => runs.stopChat(chatId),
      onEnded: (fn) => runs.onEnded(fn),
      // Your answers waiting to go in, or ion's question after the chat's agent hit its limit: the queue waits.
      answersWaiting: (chatId) => c.decisions.hasWaiting(chatId) || !!c.handoffs?.holding(chatId),
      dropQuestions: (chatId) => c.needs.supersedeChat(chatId),
    },
  });
  // A hold after a limit lifted with no run going on (a handoff that couldn't start): what's queued goes on.
  c.handoffs?.onReleased((chatId) => void queue.drain({ chatId }).catch(() => {}));
  late.ctx = { ...c, queue };
  return queue;
}

/**
 * At the start: questions about calls stopped before (none still waits) close, and questions held behind one that
 * closed while ion was stopped come to you now.
 */
function sweepNeeds(needs: NeedsService, ionQuestions: IonQuestions): void {
  needs.supersedeStoppedCalls();
  ionQuestions.sweep();
}

/**
 * ion's turns stop first (nothing an ion says after is written), then runs; your hooks stop only once no run is left
 * to ask them (each running one with all it started).
 */
async function stopWork(ctx: Ctx, turns: IonTurns): Promise<void> {
  // A sign-in ion started never outlives it (review of #35, 2026-11-23).
  await stopSignIns();
  ctx.ions.stop();
  ctx.handoffs?.stop();
  ctx.recoveries?.stop();
  await ctx.oauth.close();
  await turns.shutdown();
  await ctx.agentChecks?.checks.close();
  await ctx.runs.shutdown();
  ctx.hooks.stop();
  // ion's warm judges (Grok's `--agent-profile …/ion-judge.md`) end with it (the user, 2026-11-29).
  if (ctx.dataDir) await stopWarmAgents(ctx.dataDir);
}

/** What a run needs besides its access and servers: picks, hooks, ion's server and gate, and asking you. */
function runCtxOf(o: {
  opts: { dataDir: string; configFile: string; home?: string };
  base: () => string;
  late: { decisions?: Decisions };
  grants: Grants;
  plugins: ReturnType<typeof pluginHooks>;
  picks: { tools: Tools; skills: Skills; ionServers: IonServers };
  memory: MemoryFiles;
}) {
  const { opts, base, late } = o;
  return {
    ...{ configFile: opts.configFile, dataDir: opts.dataDir },
    // A message starts on what ion knows of its agent; a sign-in failure has it read again (Plan 22 Task 2).
    agents: harnessInfos,
    // A message's "/" and "@" picks, as its agent takes them.
    picks: (agent: string, projectId: string) => {
      const dir = loadUserConfig(opts.configFile).config.projects.find((p) => p.id === projectId)?.path;
      return pickSource({ ...o.picks, configFile: opts.configFile }, agent, dir ? [dir] : []);
    },
    ...{ beforeTool: o.plugins.before, pluginEvents: o.plugins.events },
    theirs: theirRulesOf(opts.configFile, opts.home ?? agentsHome()),
    mcp: { grants: o.grants, url: () => `${base()}/mcp`, memory: o.memory },
    gate: { url: () => `${base()}/gate` },
    // `ion` inside a run reaches ion by this port and its run key (daemon.json is out of the run's reach).
    port: () => Number(new URL(base()).port),
    // When ion stops a tool call it asks you; made here, answered through the decisions made below.
    askBlocked: {
      ask: (r: AskingRun, b: Blocked) =>
        late.decisions?.askBlocked(runScopeOf(r), b) ?? Promise.resolve("timeout" as const),
      allowed: (r: AskingRun, key: string) =>
        late.decisions?.alwaysAllowed(r.projectId, r.chatId, key) ?? false,
      never: (r: AskingRun, key: string) => late.decisions?.saidNever(r.projectId, r.chatId, key) ?? null,
    },
  };
}

/**
 * ion's sandbox decisions (the user, 2026-11-29): on Linux #62's questions (Outside); everywhere, what's blocked decided
 * by whoever approved the call, read from the OS on macOS. `runs.at` is filled in once the run manager exists.
 */
function sandboxWiring(
  d: Parameters<typeof sandboxDecisions>[0],
  opts: { dataDir: string; configFile: string },
) {
  const outside = Outside.at({ ...d, dataDir: opts.dataDir });
  const runs: { at?: (runId: string) => RunAt | null } = {};
  const { asks, report, runAt, stop } = sandboxDecisions(d, opts, runs);
  const reported = report ? { report } : {};
  return {
    runs,
    stop,
    forCtx: { outside, asks },
    forHooks: { outside, runAt, ...reported },
    forRuns: { outside, ...reported },
  };
}

/** A call Auto's judge wasn't sure of, kept for its log; said once in the daemon's log when it's new. */
function noteUnsure(unsure: UnsureLog, c: GateCall): void {
  const note = unsure.add({ ...c, input: c.input });
  if (note) console.warn(note);
}

/** The data folder, the event store and the services every connection shares. */
function openState(
  opts: { dataDir: string; configFile: string; secrets?: Secrets; net?: Net; home?: string },
  base: () => string,
): { ctx: Ctx; turns: IonTurns; stopSandbox: () => Promise<void> } {
  const { db, store, memory, record } = openStore(opts.dataDir);
  // Made after the run manager it needs; the judge, the gate and runs' questions reach it through this holder.
  const late: { decisions?: Decisions } = {};
  const conn = connectionsOf(opts, { store, db }, late);
  const { tools, oauth, skills, forRuns, cli, ionBin, servers, chatServers } = conn;
  const needs = new NeedsService(store, db);
  const grants = createGrants();
  // The judge, ion's quick model (low-decision work), ion's brain at Medium, and ion's checks of judge models.
  const { own, judge: quick, brain, judges } = ownModels(opts, { db, store }, record);
  const sb = sandboxWiring({ store, db, needs, sign: tools.sign, judge: judgeOn(own, quick) }, opts);
  // "Same question?" is judgement work: ion's brain at Medium (PR #36 final review, 2026-11-24).
  const ionQuestions = new IonQuestions({ store, db, needs, same: createSame(brain) });
  sweepNeeds(needs, ionQuestions);
  const unsure = new UnsureLog(join(opts.dataDir, "unsure.json"));
  const access = autoAccess(own, quick, late, unsure);
  const hooks = startHooks({ store, db, opts, tools, ...sb.forHooks }, { grants, base, bin: ionBin });
  // Your servers for ions' turns: only what reads, as Auto's judge agrees (the user, 2026-11-21).
  const ownNames = (agent: string) => ownServerNames({ tools, skills, configFile: opts.configFile }, agent);
  const onUnsure = (c: GateCall) => noteUnsure(unsure, c);
  const ionServers = new IonServers({ ...opts, servers, judge: judgeOn(own, quick), ownNames, onUnsure });
  const picks = { tools, skills, ionServers };
  const runCtx = runCtxOf({ opts, base, late, grants, plugins: pluginHooks(hooks, cli), picks, memory });
  // Said once in the daemon's log when this computer can't sandbox chats' agents; ion's own git runs sandboxed too.
  const kind = startSandbox(opts);
  // A file masked individually must already be a file when bubblewrap builds its mount.
  if (kind === "bwrap" && ionDenied(opts).includes(tools.file.path)) tools.file.read();
  const sandbox = startOwnAgents(opts, kind);
  const runs = new RunManager(
    store,
    { ...runCtx, access, ionBin, sandbox, servers: chatServers, ...sb.forRuns, ...forRuns },
    needs,
    db,
  );
  sb.runs.at = (runId) => runs.runAt(runId);
  // Your answers to agents' questions, ion's question at a chat's agent's limit, and its broken worker chats going on.
  // Answering an agent's question from your decisions is judgement work: ion's brain (PR #36 re-review, 2026-11-23).
  const answers = { store, db, needs, runs, configFile: opts.configFile, quick: brain, ion: ionQuestions };
  const { decisions, handoffs, recoveries } = answersOf(answers);
  late.decisions = decisions;
  const at = { runs, grants, base, ionServers, memory, recoveries };
  const { ions, turns, dreams } = startIons({ store, db, ...opts, ...at });
  const routines = routinesOf({ store, db, configFile: opts.configFile, ions });
  const suggestions = chiefSuggestions({ store, db, configFile: opts.configFile, runs, routines, memory });
  const base0 = {
    ...{ configFile: opts.configFile, dataDir: opts.dataDir, startedAt: Date.now(), version: VERSION },
    ...{ tools, oauth, unsure, ionServers, memory, dreams, handoffs, recoveries, judges, ...sb.forCtx },
    agentChecks: checksBeside(dreams, (tidying) =>
      agentChecking({ store, db, ...opts, grants, base, judges, tidying }),
    ),
  };
  const shared = { store, db, needs, decisions, grants, runs, ions, routines, suggestions, ...base0, ...cli };
  const ctx = { ...shared, hooks, skills, queue: promptQueue({ ...shared, hooks, skills }) };
  return { ctx, turns, stopSandbox: sb.stop };
}
