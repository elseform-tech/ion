import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import type { ApprovalRequest, HarnessAdapter, SandboxKind, Session, StartOpts } from "@ion/adapter-kit";
import { type EffortLevel, EV, type NewEvent } from "@ion/schema";
import { ionDirsOf } from "../access/index.js";
import { ownAgentStart } from "../access/runner.js";
import { getHarness } from "../adapters/registry.js";
import { UserError } from "../api/errors.js";
import { wrapData } from "../context/index.js";
import type { GateAnswer } from "../gate/index.js";
import { ownFolder } from "../ions/sessions.js";
import type { Grants, RunScope } from "../mcp/grants.js";
import { type Redact, redactor } from "../runs/servers.js";
import type { Plugins } from "../tools/plugins/index.js";
import { readSubagent, type Subagent } from "./file.js";
import { ONLY_READS, readOnlyIn, subagentRules, subagentVerdict } from "./gate.js";
import { type Heard, SubagentReport } from "./report.js";

export type { Subagent } from "./file.js";

/** A subagent's hard limit: past it it's stopped and the worker hears what it said so far. */
const SUBAGENT_MS = 300_000;
/** The most one subagent run may spend (its agent's reported cost), then it's stopped the same way. */
const SUBAGENT_USD = 0.5;
/** Subagents one chat run may have going at once, and in all. */
const LIVE_PER_RUN = 2;
const PER_RUN = 8;

/** The chat run calling a subagent, while it's going: its agent, model, effort and folder. */
export type Caller = {
  harness: string;
  model: string | null;
  effort: EffortLevel | null;
  cwd: string;
  chatId: string;
  projectId: string;
};

export type SubagentsDeps = {
  plugins?: Plugins;
  grants: Grants;
  store: { append(e: NewEvent): unknown };
  dataDir: string;
  configFile: string;
  /**
   * This computer's sandbox: a subagent's run starts in it, or not at all (commit security review, 2026-11-30:
   * required, so it can't be dropped; "none" only where the computer has none).
   */
  sandbox: SandboxKind;
  /** ion's gate's address (`<url>/<key>`), for an agent whose hook reports its calls there. */
  gateUrl?: () => string;
  /** The live chat run with this id; null once it ended (or it isn't a chat's run). */
  caller: (runId: string) => Caller | null;
  /** An agent's adapter (tests give their own). */
  adapter?: (id: string) => HarnessAdapter | undefined;
  home?: string;
  /** The hard limit and cost cap (tests make them small). */
  ms?: number;
  maxUsd?: number;
};

/** A subagent run while it goes: what its gate needs. */
type Live = { adapter: HarnessAdapter; cwd: string; read: number; refused: string[]; refusedAll: number };

/** The most refusals kept per subagent run for its log line (each once); the rest are only counted. */
const REFUSED_KEPT = 20;

/**
 * A refusal as kept for the log (commit security review, 2026-11-30): the tool's name as plain characters (at most 64)
 * and ion's own reason (at most 120), never the agent's text.
 */
export const refusalLine = (toolName: string, reason: string | undefined): string =>
  `${toolName.replace(/[^\w.:-]/g, "_").slice(0, 64)}: ${(reason ?? ONLY_READS).slice(0, 120)}`;

/** Keeps a refusal: counted always, kept once and only the first REFUSED_KEPT. */
export function noteRefused(l: Pick<Live, "refused" | "refusedAll">, line: string): void {
  l.refusedAll++;
  if (l.refused.length < REFUSED_KEPT && !l.refused.includes(line)) l.refused.push(line);
}

/** What a subagent is told before its own text: who started it, and that it only reads. */
const frame = (s: Subagent) =>
  `You are the subagent "${s.name}" (from the plugin ${s.plugin}), started by ion for a chat's agent. You only read: ` +
  "you can't change files, run commands that write, use MCP tools, read the web or start subagents. Your answer " +
  "goes back to the chat's agent, which decides what to change.\n\nYour own instructions, from the plugin:\n\n";

/**
 * A plugin's subagents through ion (Plan 27 Task 3): for an agent with no subagents of its own (Codex), and on every
 * other too, beside its own way. A subagent runs as a short run of its own on the calling chat's agent and model, in
 * the chat's folder, reading only (a read-only sandbox in that folder; its gate refuses anything but reads there),
 * with no MCP server (so it can't call a subagent: no nesting), within a time and cost cap; its answer goes back to the
 * worker as data. Only the subagents whose parts are on; never on an ion's turn (an ion's key has no such tool).
 */
export class Subagents {
  private readonly live = new Map<string, Live>();
  private readonly going = new Map<string, number>();
  private readonly ran = new Map<string, number>();

  constructor(private readonly d: SubagentsDeps) {}

  /** Whether this run id is a subagent's run (its gate is here). */
  owns = (runId: string): boolean => this.live.has(runId);

  /** The subagents on for this chat run's agent; none for a subagent's own run or a run that ended. */
  async list(scope: RunScope): Promise<Subagent[]> {
    const caller = this.owns(scope.runId) ? null : this.d.caller(scope.runId);
    if (!caller || !this.d.plugins) return [];
    try {
      const { agents } = await this.d.plugins.forRun(caller.harness, false);
      return agents.map(readSubagent).filter((a): a is Subagent => a !== null);
    } catch (e) {
      console.warn(`subagents: couldn't be read: ${(e as Error).name}`);
      return [];
    }
  }

  /** Runs the named subagent on the task; its answer, as data. A UserError says why it couldn't. */
  async run(scope: RunScope, name: string, task: string): Promise<string> {
    if (this.owns(scope.runId)) throw new UserError("A subagent can't start a subagent");
    const caller = this.d.caller(scope.runId);
    if (!caller) throw new UserError("This run has ended");
    const sub = (await this.list(scope)).find((s) => s.name === name);
    if (!sub) throw new UserError(`No subagent named ${name} is on`);
    const adapter = (this.d.adapter ?? ((id: string) => getHarness(id)?.adapter))(caller.harness);
    if (!adapter) throw new UserError(`Unknown agent: ${caller.harness}`);
    if ((this.going.get(scope.runId) ?? 0) >= LIVE_PER_RUN)
      throw new UserError("Two subagents are going already");
    if ((this.ran.get(scope.runId) ?? 0) >= PER_RUN)
      throw new UserError("That's enough subagents for one run");
    this.count(scope.runId, 1);
    try {
      const { heard, response } = await this.once({ sub, caller, adapter, task, callerRun: scope.runId });
      return response ?? answerOf(sub, heard);
    } finally {
      this.count(scope.runId, -1);
    }
  }

  /** A call a subagent's hook reported (its gate key's run); null when it isn't a live subagent's or can't be read. */
  async gate(runId: string, payload: unknown): Promise<GateAnswer | null> {
    const l = this.live.get(runId);
    const call = l?.adapter.gateCall?.(payload);
    if (!l || !call) return null;
    return this.verdict(l, { requestId: "gate", toolId: "gate", ...call });
  }

  private verdict(l: Live, req: ApprovalRequest): GateAnswer {
    const home = this.d.home ?? homedir();
    const v = subagentVerdict(req, subagentRules(l.cwd, { home, ionDirs: ionDirsOf(this.d) }));
    if (v.decision === "allow") l.read++;
    else noteRefused(l, refusalLine(req.toolName, v.reason));
    return v;
  }

  private count(runId: string, by: 1 | -1): void {
    this.going.set(runId, (this.going.get(runId) ?? 0) + by);
    if (by === 1) this.ran.set(runId, (this.ran.get(runId) ?? 0) + 1);
  }

  /** One subagent run: started, sent its task, read to its end or its cap, closed; its folder and keys gone. */
  private async once(o: {
    sub: Subagent;
    caller: Caller;
    adapter: HarnessAdapter;
    task: string;
    callerRun: string;
  }): Promise<{ heard: Heard; response: string | null }> {
    const { caller, adapter } = o;
    const id = `sub_${randomUUID()}`;
    const live: Live = { adapter, cwd: caller.cwd, read: 0, refused: [], refusedAll: 0 };
    const began = Date.now();
    const report = new SubagentReport((event) => this.d.store.append(event), {
      id,
      chatId: caller.chatId,
      runId: o.callerRun,
    });
    report.started(o.sub.name, o.task, caller.harness, caller.model);
    this.live.set(id, live);
    let own: string | undefined;
    const abort = new AbortController();
    let session: Session | undefined;
    let redact = redactor([]);
    try {
      own = ownFolder(this.d.dataDir, "subagent", id);
      const start = await this.startOpts({ ...o, id, own, signal: abort.signal, live });
      redact = start.redact;
      session = await adapter.start(start.opts);
      const heard = await this.within(session, abort, { ...o, report, redact });
      const response = heard.last ? answerOf(o.sub, heard) : null;
      report.heard(heard, response);
      said(o, { live, heard, ms: Date.now() - began, redact });
      return { heard, response };
    } catch (error) {
      const reason = error instanceof UserError ? redact(error.message) : "The subagent could not run.";
      report.finished({ status: "failed", reason });
      if (error instanceof Error && redact(error.message) !== error.message) throw new UserError(reason);
      throw error;
    } finally {
      this.live.delete(id);
      this.d.grants.revoke(id);
      await session?.close().catch(() => {});
      if (own) rmSync(own, { recursive: true, force: true });
    }
  }

  private async startOpts(o: {
    sub: Subagent;
    caller: Caller;
    adapter: HarnessAdapter;
    id: string;
    own: string;
    signal: AbortSignal;
    live: Live;
  }): Promise<{ opts: StartOpts; redact: Redact }> {
    const { caller } = o;
    // A gate key for this run only (no MCP key at all: no ion tools, so no subagent of its own).
    const scope: RunScope = {
      kind: "run",
      projectId: caller.projectId,
      chatId: caller.chatId,
      runId: o.id,
      memory: "none",
    };
    const gateKey = o.adapter.gateCall && this.d.gateUrl ? this.d.grants.create(scope, "gate") : null;
    const start = await ownAgentStart(this.d, caller.cwd, caller.harness);
    const sandbox = readOnlyIn(start.sandbox, caller.cwd);
    // Fail closed: where this computer has a sandbox, a run the agent can't put in it doesn't start.
    if (this.d.sandbox !== "none" && (!sandbox || !o.adapter.sandbox))
      throw new UserError(`${caller.harness} can't run in ion's sandbox here`);
    const opts: StartOpts = {
      cwd: caller.cwd,
      model: caller.model,
      effort: caller.effort,
      instructions: frame(o.sub) + o.sub.body,
      mcpServers: [],
      ...(gateKey ? { gate: { url: `${this.d.gateUrl!()}/${gateKey}` } } : {}),
      ...(start.envDrop ? { envDrop: start.envDrop } : {}),
      ...(sandbox ? { sandbox } : {}),
      // Without your agent's personal setup, its own files in ion's folder for this run.
      lean: o.own,
      signal: o.signal,
      decide: async (req: ApprovalRequest) => this.verdict(o.live, req).decision,
    };
    return { opts, redact: redactor([gateKey ?? undefined, ...(start.envDrop?.values ?? [])]) };
  }

  /** Sends the task and reads the run to its end, its time limit or its cost cap; its usage counts as the chat's. */
  private async within(
    session: Session,
    abort: AbortController,
    o: { caller: Caller; task: string; callerRun: string; report: SubagentReport; redact: Redact },
  ): Promise<Heard> {
    const heard: Heard = { last: "", failed: "", cost: 0 };
    const stop = (why: string) => {
      heard.stopped ??= why;
      abort.abort();
      void session.interrupt().catch(() => {});
      void session.close().catch(() => {});
    };
    const timer = setTimeout(() => stop("its time limit"), this.d.ms ?? SUBAGENT_MS);
    try {
      await session.send({ text: o.task });
      for await (const e of session.events()) {
        this.hear(e, heard, o);
        if (heard.cost > (this.d.maxUsd ?? SUBAGENT_USD)) stop("its cost cap");
        if (heard.stopped) break;
      }
    } finally {
      clearTimeout(timer);
    }
    return heard;
  }

  private hear(
    e: { type: string; data: unknown },
    heard: Heard,
    o: { caller: Caller; callerRun: string; report: SubagentReport; redact: Redact },
  ): void {
    const d = (e.data ?? {}) as Record<string, unknown>;
    if (e.type !== EV.usageReported) {
      hearActivity(e.type, d, heard, o);
      return;
    }
    if (typeof d.costUsd === "number") heard.cost += d.costUsd;
    // What it spent is the chat run's, as its other work is (its cost, its agent's ledger).
    const data = { ...o.redact(d), harness: o.caller.harness };
    this.d.store.append({
      type: EV.usageReported,
      data,
      chatId: o.caller.chatId,
      runId: o.callerRun,
      origin: "adapter",
    });
  }
}

function hearActivity(
  type: string,
  d: Record<string, unknown>,
  heard: Heard,
  { report, redact }: { report: SubagentReport; redact: Redact },
): void {
  if (type === EV.runStarted) report.model(redact(d.model));
  if (type === EV.thinkingDelta) report.activity("thinking");
  if (type === EV.messageDelta || type === EV.messageCompleted) report.activity("replying");
  if (type === EV.toolStarted)
    report.tool(redact({ name: d.name, toolId: d.toolId, kind: d.kind, summary: d.summary }));
  if (type === EV.toolFinished)
    report.toolFinished(redact({ toolId: d.toolId, ok: d.ok, summary: d.summary }));
  if (type === EV.runFinished) heard.status = String(d.status ?? "");
  if (type === EV.messageCompleted) {
    heard.last = redact(String(d.text ?? ""));
    report.reply(heard.last);
  }
  if (type === EV.error) heard.failed = redact(String(d.message ?? ""));
}

/** One line in the daemon's log per subagent run: how long, what it read and was refused, what it spent. */
function said(
  o: { sub: Subagent; caller: Caller },
  r: { live: Live; heard: Heard; ms: number; redact: Redact },
): void {
  const refused = r.live.refused.length ? ` (${r.live.refused.slice(0, 3).join("; ")})` : "";
  const stopped = r.heard.stopped ? `, stopped at ${r.heard.stopped}` : "";
  console.log(
    r.redact(
      `subagent ${o.sub.name} on ${o.caller.harness} in ${o.caller.chatId}: ${(r.ms / 1000).toFixed(1)} s, ` +
        `${r.live.read} reads allowed, ${r.live.refusedAll} refused${refused}, $${r.heard.cost.toFixed(4)}${stopped}`,
    ),
  );
}

/** The subagent's answer as the worker gets it: its words, as data, and a line when it stopped early or failed. */
function answerOf(s: Subagent, h: Heard): string {
  const note = h.stopped ? `\n\n(ion stopped it at ${h.stopped}.)` : "";
  if (!h.last && h.failed) throw new UserError(`${s.name} failed: ${h.failed}`);
  if (!h.last) return `${s.name} said nothing.${note}`;
  return wrapData(`subagent ${s.name}`, h.last) + note;
}
