import { Holding } from "./holding.js";
import { homedir } from "node:os";
import { ionDirsOf } from "../access/index.js";
import type { RunCtx } from "./run-ctx.js";
import { appSummary, hostedApp, type NativeBlock } from "../access/native-app.js";
import type { ApprovalRequest, Decision, GateCall } from "@ion/adapter-kit";
import { EV, type IonEvent } from "@ion/schema";
import { githubAccountRead } from "../access/github.js";
import { type Access, type AccessVerdict, hardRuleFor, onlyPlugin, waryData } from "../access/index.js";
import { type TheirRules, theirSay } from "../access/agent-rules.js";
import type { Blocked, Held } from "../decisions/blocked.js";
import { type GateAnswer, GateAllows } from "../gate/index.js";
import type { EventStore } from "../store/index.js";
import { agentKey, agentMcp, gatewayKey, HANDOFF_MS, sameCallKey } from "./handoff.js";
import { type CheckPoint, HookMemo } from "./hook-memo.js";
import { AfterGate } from "./after-gate.js";
import type { Served } from "./servers.js";
import { decideByPolicy } from "./policy.js";

/** What a permission decision needs to know about the run asking. */
export type AskingRun = {
  /** "Use ion's tools" is off: your hooks and plugins' hooks don't run on its calls (the user, 2026-11-29). */
  noIonTools?: true;
  chatId: string;
  runId: string;
  projectId: string;
  /** What you asked in this run (the judge sees this, never replayed history). */
  request: string;
  /** A worker brief, never direct user permission to read an account. */
  prompt?: string;
  access: "auto" | "full";
  mcpKey?: string;
  /** Your servers this run reaches through ion's gateway (ion decides each of their calls there). */
  viaIon?: string[];
  upstreams?: ReadonlyMap<string, Served>;
  /** This run's skills plugin (in ion's data folder): it may read and run the files there, never write them. */
  pluginDir?: string;
  /** The skills you picked with "/" for this message (the judge is told, in ion's words). */
  picked?: string[];
  /** Its agent runs in the OS sandbox, away from ion's folders: ion's guesses that only guarded its key go. */
  sandboxed?: boolean;
  /** Its agent (harness id): its own allow and deny rules apply to its chats only. */
  harness?: string;
  /** Its folder (the chat's worktree): where your hooks run. */
  cwd?: string;
};

/** What Auto is told besides the call: a check that didn't finish, ion's guess, your agent's own rules. */
type AutoHow = { checksFailed: boolean; wary?: Verdict; notes?: string[]; allowedBy?: string };

/** route: a safer way the agent is told with ion's no. wary: ion's own guess, which asks you (the user, 2026-11-21). */
type Verdict = {
  decision: Decision;
  by: "policy" | "full" | "ion" | "gate" | "you" | "hook";
  reason?: string;
  route?: string;
  wary?: true;
  /** What the judge said before you were asked (the user, 2026-11-21): no, or that it wasn't sure. */
  judge?: "deny" | "unsure";
  /** What the step shows besides: a plugin's hook cut at its time, or its warning (Plan 24). */
  note?: string;
};

/**
 * Your "Before a tool runs" hooks and plugins' PreToolUse hooks on a call, checked at `at`: a refusal with its reason;
 * a check that didn't finish (one line, for Auto-approval); or null to go on. `note`: what the step shows.
 */
export type BeforeTool = ((
  r: AskingRun,
  call: Pick<ApprovalRequest, "toolName" | "kind" | "summary" | "input" | "mcpServer" | "added">,
  at?: CheckPoint,
) => Promise<{ reason: string; note?: string } | { failed?: true; note?: string; ask?: string } | null>) & {
  /** What their once-per-call memo keys a call on (the call in Claude's names: hooks/before.ts); else ion's own. */
  key?: (r: AskingRun, call: ApprovalRequest, at: CheckPoint) => string;
  /** The run ended: what's kept for it goes. */
  forget?: (runId: string) => void;
};

/**
 * Asks you about a tool call ion stopped, holding it until you answer or 4 minutes pass; `allowed` says whether
 * you said "Always allow" for exactly this action (tool and input) in the run's project.
 */
export type AskBlocked = {
  ask: (r: AskingRun, b: Blocked) => Promise<Held>;
  allowed: (r: AskingRun, key: string) => boolean;
  /** What you said never to, when it's exactly this action (a kept "Don't allow"): refused in every mode. */
  never?: (r: AskingRun, key: string) => string | null;
};

/** The exact action: its tool and its whole input. */
const actionKey = (req: ApprovalRequest) => `${req.toolName} ${JSON.stringify(req.input)}`;
const INPUT_SHOWN = 1000;

const HELD: Record<Held, Omit<Verdict, "decision"> & { decision: Decision }> = {
  allow: { decision: "allow", by: "you", reason: "You allowed it" },
  deny: { decision: "deny", by: "you", reason: "You said no" },
  timeout: { decision: "deny", by: "ion", reason: "No answer in 4 minutes" },
};

/**
 * What a gate allow and a later prompt are matched on: the same call, on everything that was judged (its kind,
 * server, tool and input; an MCP call on your servers by server, tool and arguments).
 */
const callKey = (r: AskingRun, c: GateCall & { added?: string[] }, side: "gate" | "prompt") => ({
  kind: "call",
  id: sameCallKey(c, side, r.viaIon),
});

/** Allows decided for exactly this call (never the gate's loose allows, nor the policy's), which may hand off. */
const HANDED = new Set<Verdict["by"]>(["ion", "you", "full"]);

/** What the judge said when it didn't allow: no, or unsure; null when it allowed or a rule decided. */
function judgeSaid(v: AccessVerdict): "deny" | "unsure" | null {
  if (v.source !== "judge" || v.decision !== "deny" || v.undecided) return null;
  return v.unsure ? "unsure" : "deny";
}

/** The verdict with what the step shows besides, if anything. */
const withNote = (v: Verdict, note?: string): Verdict => (note ? { ...v, note } : v);

/** Added to every Auto deny an agent reads: the way through is asking you. */
const ASK_HINT = " — if it's needed, ask the user with ion's ask tool";

/**
 * Every permission request a harness makes. Inside the worktree (and ion's own MCP tools): allowed by policy.
 * Anything else goes by the run's access: Full access allows it; Auto lets ion decide (rules, then the judge).
 * The run never pauses for you. Each decision is stored after the request it answers.
 */
export class Approvals {
  private readonly requested = new Map<string, () => void>();
  private readonly allows = new GateAllows();
  /** Calls the gate allowed, for their after-tool reports (Plan 24 Task 5). */
  private readonly ran = new AfterGate();
  private readonly holds = new Holding();
  /** Calls on your servers the agent's side just allowed: ion's gateway doesn't ask the judge (or you) again. */
  private readonly handoffs = new GateAllows(Date.now, HANDOFF_MS);
  /** What your hooks said of each call, for the run's later checks of the same call. */
  private readonly hooked = new HookMemo<Awaited<ReturnType<BeforeTool>>>();
  private gateCount = 0;

  constructor(
    private readonly store: EventStore,
    private readonly access: Access | undefined,
    /** False once the run has ended (interrupt, shutdown): its log is closed. */
    private readonly isOpen: (runId: string) => boolean,
    private readonly opts: {
      /** Your home folder and ion's own folders: what no run may touch, in any access mode. */
      own: { home: string; ionDirs: string[] };
      /** When the judge says no (or can't decide), ion asks you instead of just refusing. */
      askBlocked?: AskBlocked;
      /** Your "Before a tool runs" hooks: after ion's own files, before everything else. */
      beforeTool?: BeforeTool;
      nativeBlock?: NativeBlock;
      /** The run's agent's own allow and deny rules (your settings for it), as your decisions; deny wins. */
      theirs?: (r: AskingRun) => TheirRules | null;
    },
  ) {}

  /** A permission prompt from the harness. One the gate already allowed is answered from that allow. */
  async decide(r: AskingRun, req: ApprovalRequest, roots: string[]): Promise<Decision> {
    await this.waitForRequest(req.requestId);
    if (!this.isOpen(r.runId)) return "deny";
    // ion's own files hold on a call the gate allowed too (security review, 2026-11-28).
    let v: Verdict =
      !this.ownFiles(r, req, roots) && this.allows.take(r.runId, callKey(r, req, "prompt"))
        ? { decision: "allow", by: "gate" }
        : await this.verdict(r, req, roots, "prompt");
    if (!this.isOpen(r.runId)) return "deny";
    if (v.decision === "allow") v = this.nativeRefusal(r, req, "prompt") ?? v;
    this.record(r, { requestId: req.requestId, ...v });
    this.handOff(r, req, v);
    return v.decision;
  }

  /**
   * A tool call reported by the harness's own hook, before it runs. Native app refusals are recorded even
   * when the adapter never starts a tool; an allow is kept for the permission prompt that may follow.
   */
  async gate(r: AskingRun, call: GateCall, roots: string[]): Promise<GateAnswer> {
    if (!this.isOpen(r.runId)) return { decision: "deny", reason: "This run has ended" };
    const req: ApprovalRequest = { requestId: `g${++this.gateCount}`, toolId: "", ...call };
    let v = await this.holds.during(r.runId, this.verdict(r, req, roots, "gate"));
    if (v.decision === "allow") v = this.nativeRefusal(r, req, "gate") ?? v;
    if (!this.isOpen(r.runId)) return { decision: "deny", reason: "This run has ended" };
    this.handOff(r, req, v);
    if (v.decision === "allow") this.allows.add(r.runId, callKey(r, call, "gate"));
    if (v.decision === "allow") this.ran.allowed(r.runId, callKey(r, call, "gate"));
    return this.answer(r, req, v);
  }

  /**
   * A tools/call ion's gateway is about to send to one of your servers, with its real name and input: ion's own
   * files and keys first; then, if the agent's side just allowed exactly this call, that allow; else the run's
   * access, as for any call. Recorded like the gate's; never kept for a later prompt.
   */
  async gateway(r: AskingRun, call: GateCall, roots: string[]): Promise<GateAnswer> {
    if (!this.isOpen(r.runId)) return { decision: "deny", reason: "This run has ended" };
    const req: ApprovalRequest = { requestId: `g${++this.gateCount}`, toolId: "", ...call };
    const own = this.ownFiles(r, req, roots);
    let v: Verdict;
    if (own && !own.wary) v = own;
    else if (!own && this.handoffs.take(r.runId, gatewayKey(call))) v = { decision: "allow", by: "gate" };
    else v = await this.verdict(r, req, roots, "gateway"); // a guess is judged or asked there
    if (!this.isOpen(r.runId)) return { decision: "deny", reason: "This run has ended" };
    return this.answer(r, req, v);
  }

  /** Records ion's or your decision on a reported call, and answers it. */
  private answer(r: AskingRun, req: ApprovalRequest, v: Verdict): GateAnswer {
    if (v.by === "policy" && v.decision === "deny" && hostedApp(req))
      this.record(r, { requestId: req.requestId, ...v, summary: appSummary(req) });
    else if (v.by === "ion" || v.by === "you" || v.by === "hook" || v.note)
      this.record(r, { requestId: req.requestId, ...v, summary: req.summary });
    if (v.decision === "allow") return { decision: "allow" };
    // A hook's no is yours, said in its own words.
    if (v.by === "hook") return { decision: "deny", reason: v.reason ?? "Not allowed" };
    // ion's own no says the safer route (the user, 2026-11-21); others, that asking you is the way through.
    const after = v.route ? ` — ${v.route}` : ASK_HINT;
    return { decision: "deny", reason: `${v.reason ?? "Not allowed"}${after}` };
  }

  /** The agent's side allowed a call on one of your servers ion's gateway serves: the gateway takes that allow. */
  private handOff(r: AskingRun, req: ApprovalRequest, v: Verdict): void {
    const key = r.viaIon?.length ? agentKey(req, r.viaIon) : null;
    if (!key) return;
    // A no on the agent's side: nothing it allowed of this call before still stands.
    if (v.decision !== "allow") while (this.handoffs.take(r.runId, key));
    else if (HANDED.has(v.by) && !this.handoffs.has(r.runId, key)) this.handoffs.add(r.runId, key);
  }

  /** An after-tool report of this call counts: ion's gate allowed it in this run (once each), within its rate. */
  ranAllowed(r: AskingRun, call: GateCall): boolean {
    return this.ran.counts(r.runId, callKey(r, call, "gate"));
  }

  /** Whether a run's "result too big" note for after-tool hooks is said now: once per run. */
  skippedOnce(r: AskingRun): boolean {
    return this.ran.skippedOnce(r.runId);
  }

  /** The run ended: its gate allows go. */
  forget(runId: string): void {
    this.allows.drop(runId);
    this.ran.drop(runId);
    this.handoffs.drop(runId);
    this.holds.drop(runId);
    this.hooked.drop(runId);
    this.opts.beforeTool?.forget?.(runId);
  }

  /** Told when ion starts and stops holding one of this run's gate calls (its agent's silence check waits). */
  holding(runId: string): { on(listener: (held: boolean) => void): void } {
    return { on: (f) => this.holds.listen(runId, f) };
  }

  private record(r: AskingRun, v: Verdict & { requestId: string; summary?: string }): void {
    const data = {
      requestId: v.requestId,
      decision: v.decision,
      by: v.by,
      ...(v.reason ? { reason: v.reason } : {}),
      ...(v.summary ? { summary: v.summary } : {}),
      ...(v.judge ? { judge: v.judge } : {}),
      ...(v.note ? { note: v.note } : {}),
    };
    this.store.append({
      chatId: r.chatId,
      runId: r.runId,
      origin: "daemon",
      type: EV.approvalResolved,
      data,
    });
  }

  /** Call with every stored adapter event: an approval.requested lets its decision be stored after it. */
  noteStored(e: IonEvent): void {
    if (e.type !== EV.approvalRequested) return;
    const id = (e.data as { requestId: string }).requestId;
    const waiter = this.requested.get(id);
    if (waiter) {
      this.requested.delete(id);
      waiter();
    } else this.requested.set(`seen:${id}`, () => {});
  }

  /**
   * ion's own files and keys: refused first, in every access mode; a check that fails refuses too. A guess (wary)
   * asks you instead, in every mode (the user, 2026-11-21).
   */
  private ownFiles(r: AskingRun, req: ApprovalRequest, roots: string[]): Verdict | null {
    try {
      const plugin = r.pluginDir;
      const v = hardRuleFor(req, {
        roots,
        ...this.opts.own,
        ...(plugin ? { plugin } : {}),
        ...(r.sandboxed ? { sandboxed: true } : {}),
      });
      if (!v) return null;
      return {
        decision: "deny",
        by: "ion",
        reason: v.reason,
        route: v.route,
        ...(v.wary ? { wary: v.wary } : {}),
      };
    } catch {
      return { decision: "deny", by: "ion", reason: "ion couldn't check its own files" };
    }
  }

  /** Reads only the run's own skills plugin (a skill's files): allowed like the worktree, without the judge. */
  private readsPlugin(r: AskingRun, req: ApprovalRequest, roots: string[]): boolean {
    if (!r.pluginDir) return false;
    try {
      return onlyPlugin(req, { roots, ...this.opts.own, plugin: r.pluginDir });
    } catch {
      return false;
    }
  }

  /**
   * Your hooks' no; or that one of them didn't finish (hooks that couldn't be asked at all count too). Once per call:
   * a later check of the same call in the run gets what they said, a no included.
   */
  private async hooksOn(
    r: AskingRun,
    req: ApprovalRequest,
    at: CheckPoint,
  ): Promise<Verdict | { checksFailed: boolean; note?: string; ask?: string } | null> {
    const before = this.opts.beforeTool;
    if (!before || r.noIonTools) return null;
    const key = this.hookKey(before, r, req, at);
    const said = await this.hooked.once(r, { key, at }, () =>
      before(r, req, at).catch(() => ({ failed: true as const })),
    );
    if (!said) return null;
    const note = said.note ? { note: said.note } : {};
    if ("reason" in said) return { decision: "deny", by: "hook", reason: said.reason, ...note };
    return { checksFailed: !!said.failed, ...note, ...(said.ask ? { ask: said.ask } : {}) };
  }

  /**
   * The key the hooks' memo keeps a call by: theirs (the call in Claude's names), else ion's own. Theirs reads what the
   * agent sent, so one that throws is ion's own key (Task 3 review, Minor 4): the hooks still run, and a translation
   * that throws there too is a check that didn't finish.
   */
  private hookKey(before: BeforeTool, r: AskingRun, req: ApprovalRequest, at: CheckPoint): string {
    try {
      const k = before.key?.(r, req, at);
      if (k !== undefined) return k;
    } catch {
      // ion's own key, below.
    }
    return sameCallKey(req, at, r.viaIon);
  }

  private nativeRefusal(r: AskingRun, req: ApprovalRequest, at: CheckPoint): Verdict | undefined {
    if (at === "gateway" || r.harness !== "codex" || req.mcpServer !== "codex_apps") return;
    const app = hostedApp(req);
    const reason = app ? this.opts.nativeBlock?.(app.name) : "Unknown Codex app.";
    if (reason) return { decision: "deny", by: "policy", reason, route: "Do not switch accounts" };
  }

  private async verdict(
    r: AskingRun,
    req: ApprovalRequest,
    roots: string[],
    at: CheckPoint,
  ): Promise<Verdict> {
    const own = this.ownFiles(r, req, roots);
    if (own && !own.wary) return own;
    const yours = this.yours(r, req, at);
    if ("decision" in yours) return yours;
    const hooks = await this.hooksOn(r, req, at);
    if (hooks && "decision" in hooks) return hooks;
    const how = { ...yours, checksFailed: !!hooks?.checksFailed };
    if (isAccountRead(r, req, at, how)) how.allowedBy = "Read the connected GitHub account";
    const v = await this.afterHooks(r, req, roots, { own, how });
    // A hook that asks first (Task 3 review, Minor 2), only about what would otherwise go ahead (scan, 2026-11-28: it
    // came first, so ion's no became a question): you're asked in Auto; in Full it's a note on the step.
    if (hooks?.ask && v.decision !== "deny" && v.by !== "you" && r.access !== "full")
      return withNote(await this.hookAsks(r, req, hooks.ask), hooks.note);
    return withNote(v, [hooks?.note, hooks?.ask].filter(Boolean).join("; "));
  }

  /** A plugin hook asks first: you're asked, with its words; with no one to ask, it's a no. */
  private async hookAsks(r: AskingRun, req: ApprovalRequest, ask: string): Promise<Verdict> {
    if (!this.opts.askBlocked) return { decision: "deny", by: "hook", reason: ask };
    return this.askYou(this.opts.askBlocked, r, req, { reason: ask });
  }

  /** After your hooks and plugins' hooks: ion's guess, policy, then Full or Auto. */
  private async afterHooks(
    r: AskingRun,
    req: ApprovalRequest,
    roots: string[],
    { own, how }: { own: Verdict | null; how: AutoHow },
  ): Promise<Verdict> {
    // A guess: in Full (no judge) it asks you; in Auto the judge decides, shown what will run.
    if (own && r.access === "full") return this.wary(r, req, own);
    if (own) return this.auto(r, req, roots, { ...how, wary: own });
    if (
      decideByPolicy(req, { roots, ionMcp: Boolean(r.mcpKey) }) === "allow" ||
      this.readsPlugin(r, req, roots)
    )
      return { decision: "allow", by: "policy" };
    if (r.access === "full") return { decision: "allow", by: "full" };
    return this.auto(r, req, roots, how);
  }

  /**
   * What you decided: your saved never, and your agent's own rules (the user, 2026-11-21), both holding in every mode,
   * Full too, as a no; else what Auto is told of the agent's rules (its allow, lines for the judge).
   */
  private yours(r: AskingRun, req: ApprovalRequest, at: CheckPoint): Verdict | Omit<AutoHow, "checksFailed"> {
    const blocked = this.nativeRefusal(r, req, at);
    if (blocked) return blocked;
    const never = this.opts.askBlocked?.never?.(r, actionKey(req));
    if (never)
      return { decision: "deny", by: "you", reason: `You said never: ${never}`, route: "do something else" };
    const theirs = this.theirRules(r);
    const said = theirs && theirSay(req, theirs);
    if (said?.decision === "deny") return { ...said, by: "you", route: "do something else" };
    return {
      ...(theirs?.notes.length ? { notes: theirs.notes } : {}),
      ...(said ? { allowedBy: said.reason } : {}),
    };
  }

  /** The run's agent's own rules; ones that can't be read are none. */
  private theirRules(r: AskingRun): TheirRules | null {
    try {
      return this.opts.theirs?.(r) ?? null;
    } catch {
      return null;
    }
  }

  /** What Auto is told about the run: its chat, request and roots, picks and plugin, and `how`. */
  private atOf(r: AskingRun, roots: string[], how: AutoHow) {
    return {
      ...{ chatId: r.chatId, projectId: r.projectId, text: r.request, roots },
      ...(r.pluginDir ? { plugin: r.pluginDir } : {}),
      ...(r.picked?.length ? { picked: r.picked } : {}),
      ...(how.notes?.length ? { notes: how.notes } : {}),
      ...(how.allowedBy ? { allowedBy: how.allowedBy } : {}),
      ...(how.checksFailed ? { checksFailed: true } : {}),
    };
  }

  /** Auto: ion's rules, then the judge (told when one of your checks before tools run didn't finish). */
  private async auto(r: AskingRun, req: ApprovalRequest, roots: string[], how: AutoHow): Promise<Verdict> {
    if (!this.access)
      return { decision: "deny", by: "ion", reason: "ion couldn't decide: Auto isn't set up" };
    const { wary } = how;
    const data =
      wary &&
      waryData(
        req,
        { roots, ...this.opts.own, ...(r.pluginDir ? { plugin: r.pluginDir } : {}) },
        wary.reason ?? "",
      );
    const v = await this.access.decide({ ...this.atOf(r, roots, how), ...(data ? { wary: data } : {}) }, req);
    // The judge's no (or unsure) on ion's guess: you're asked, as ion is wary.
    if (wary && v.decision === "deny" && v.source === "judge") return this.waryJudged(r, req, wary, v);
    return this.afterJudge(r, req, v);
  }

  /** A rule's no (your secrets, ion's files) stands. The judge's no or unsure is a question for you. */
  private async afterJudge(r: AskingRun, req: ApprovalRequest, v: AccessVerdict): Promise<Verdict> {
    const judge = judgeSaid(v);
    if (v.source === "judge" && v.decision === "deny" && this.opts.askBlocked) {
      const how = {
        ...(v.undecided ? { undecided: true as const } : {}),
        ...(judge === "unsure" ? { unsure: true as const } : {}),
      };
      const asked = await this.askYou(this.opts.askBlocked, r, req, { reason: v.reason, ...how });
      return { ...asked, ...(judge ? { judge } : {}) };
    }
    return { decision: v.decision, by: "ion", reason: v.reason, ...(judge ? { judge } : {}) };
  }

  /** ion's guess asked of you after the judge's no or unsure: what the judge said is recorded with your answer. */
  private async waryJudged(
    r: AskingRun,
    req: ApprovalRequest,
    wary: Verdict,
    v: AccessVerdict,
  ): Promise<Verdict> {
    const said = judgeSaid(v);
    return { ...(await this.wary(r, req, wary)), ...(said ? { judge: said } : {}) };
  }

  /** ion's guess, asked of you (in Full, or after the judge's no); with no one to ask, refused with its route. */
  private async wary(r: AskingRun, req: ApprovalRequest, v: Verdict): Promise<Verdict> {
    if (!this.opts.askBlocked) return v;
    return this.askYou(this.opts.askBlocked, r, req, { reason: v.reason ?? "", wary: true });
  }

  /** The judge said no (or ion is wary): unless you always allow exactly this action here, ask you and hold the call. */
  private async askYou(
    a: AskBlocked,
    r: AskingRun,
    req: ApprovalRequest,
    { reason, ...how }: { reason: string; wary?: true; unsure?: true; undecided?: true },
  ): Promise<Verdict> {
    const key = actionKey(req);
    if (a.allowed(r, key)) return { decision: "allow", by: "you", reason: "You always allow this" };
    const full = JSON.stringify(req.input, null, 2);
    const cut = full.length > INPUT_SHOWN;
    const input = cut ? `${full.slice(0, INPUT_SHOWN)}\n… (cut)` : full;
    const b = {
      ...{ requestId: req.requestId, summary: req.summary, reason, input, key },
      ...(cut ? { cut } : {}),
      ...how,
    };
    return HELD[await a.ask(r, b)];
  }

  /** Resolves once the adapter's approval.requested for this id is stored, so the log stays in order. */
  private waitForRequest(requestId: string): Promise<void> {
    if (this.requested.has(`seen:${requestId}`)) return Promise.resolve();
    return new Promise((resolve) => this.requested.set(requestId, resolve));
  }
}

function isAccountRead(r: AskingRun, req: ApprovalRequest, at: CheckPoint, how: AutoHow): boolean {
  if (how.allowedBy || how.checksFailed || r.prompt !== undefined || !r.upstreams) return false;
  if (req.kind !== "mcp" && req.kind !== "other") return false;
  if (req.mcpServer && req.mcpServer !== "github") return false;
  const call = at === "gateway" ? req : agentMcp(req, r.viaIon ?? []);
  return !!call && githubAccountRead(r.upstreams.get("github"), call, r.request);
}

export function approvalsFor(store: EventStore, ctx: RunCtx, open: (id: string) => boolean) {
  const { nativeBlock, askBlocked, beforeTool, theirs } = ctx;
  return new Approvals(store, ctx.access, open, {
    own: { home: homedir(), ionDirs: ionDirsOf(ctx) },
    nativeBlock,
    askBlocked,
    beforeTool,
    theirs,
  });
}
