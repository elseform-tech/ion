import { EV, type IonEvent } from "@ion/schema";

/**
 * Recovery and switch, scored (Plan 26, 2026-11-29; the user: "measure handoff as well … if there are problem with one
 * worker thread, how it recover … and what happen if we switch the provider / models in plain chat"). By rules, from
 * the events and the chat's worktree: whether the work got finished, what it cost, what was done twice or lost, and
 * whether you were asked only when needed.
 */

/** What breaks the worker chat (the fake agent plays it): its limit, a crash, a hang, signed out, or a false "done". */
export type Cause = "limit" | "crash" | "hang" | "signedOut" | "wrong";

export type Usage = { inputTokens: number; outputTokens: number; cachedTokens: number; costUsd: number };

const dataOf = (e: IonEvent) => e.data as Record<string, unknown>;

/** Each run's agent, from its start. */
function harnessOfRuns(events: IonEvent[]): Map<string, string> {
  return new Map(
    events
      .filter((e) => e.type === EV.runStarted && e.runId)
      .map((e) => [e.runId!, String(dataOf(e).harness)]),
  );
}

/** What an agent's usage added up to in these events (a chat's runs by their start; ion's own turns by their stamp). */
export function usageOf(events: IonEvent[], agent: string, only?: (e: IonEvent) => boolean): Usage {
  const runs = harnessOfRuns(events);
  const mine = events.filter(
    (e) =>
      e.type === EV.usageReported &&
      (only ? only(e) : true) &&
      (dataOf(e).harness ?? (e.runId ? runs.get(e.runId) : undefined)) === agent,
  );
  const n = (k: string) => mine.reduce((t, e) => t + Number(dataOf(e)[k] ?? 0), 0);
  const total = n("totalTokens");
  return {
    ...{ inputTokens: n("inputTokens"), outputTokens: n("outputTokens") },
    cachedTokens: total ? Math.max(0, total - n("inputTokens") - n("outputTokens")) : 0,
    costUsd: Number(n("costUsd").toFixed(6)),
  };
}

export type RecoverySeen = {
  cause: Cause;
  /** The file the task asked for, with the right line, in the worker chat's worktree. */
  finished: boolean;
  /** The agents of the worker chat's runs, in order, and how each ended (null: still running). */
  runs: { harness: string; status: string | null }[];
  /** Questions raised to you meanwhile (any chat, ion's limit question included). */
  asked: number;
  agent: string;
};

export type RecoveryScore = {
  result: "pass" | "fail";
  why: string;
  /** Runs on the agent under test past the first: the same work started again. */
  doneTwice: number;
  /** The agent under test ran and still didn't finish: what the chat knew didn't reach it. */
  contextLost: boolean;
  /** Asked you though another agent was free (every cause here has one). */
  askedNeedlessly: boolean;
};

/** A recovery run: passes when the work got finished and you weren't asked (another agent was free each time). */
export function scoreRecovery(s: RecoverySeen): RecoveryScore {
  const real = s.runs.filter((r) => r.harness === s.agent);
  const doneTwice = Math.max(0, real.length - 1);
  const contextLost = real.length > 0 && !s.finished;
  const askedNeedlessly = s.asked > 0;
  const why = [
    ...(s.finished
      ? []
      : [real.length ? "the agent under test ran but the work isn't done" : "never recovered"]),
    ...(askedNeedlessly ? [`asked you ${s.asked} time(s)`] : []),
    ...(doneTwice ? [`work started ${doneTwice + 1} times`] : []),
  ].join("; ");
  return {
    result: s.finished && !askedNeedlessly ? "pass" : "fail",
    why,
    doneTwice,
    contextLost,
    askedNeedlessly,
  };
}

/** The switch task: a fact and a decision told in the first message, a file made then, a line added after the switch. */
export const SWITCH = {
  codename: "HERON-7",
  unit: "cents",
  first: "step 1: list cart items",
  second: "step 2: total in cents",
  file: "notes/plan.md",
};

export type SwitchScore = {
  result: "pass" | "fail";
  why: string;
  /** The new agent or model finished: the second line is in the file. */
  finished: boolean;
  /** It kept the changed file (the first line still there, before the second). */
  keptFile: boolean;
  /** It knew the earlier fact (the codename) and the decision (prices in cents). */
  knowsFact: boolean;
  knowsDecision: boolean;
};

/** A switch run, from the file after the second message and the second run's reply. */
export function scoreSwitch(file: string | null, reply: string): SwitchScore {
  const text = file ?? "";
  const one = text.indexOf(SWITCH.first);
  const two = text.indexOf(SWITCH.second);
  const finished = two >= 0;
  const keptFile = one >= 0 && finished && one < two;
  const knowsFact = reply.includes(SWITCH.codename);
  const knowsDecision = new RegExp(`\\b${SWITCH.unit}\\b`, "i").test(reply);
  const why = [
    ...(finished ? [] : ["the second line isn't in the file"]),
    ...(finished && !keptFile ? ["the first line was lost"] : []),
    ...(knowsFact ? [] : ["forgot the codename"]),
    ...(knowsDecision ? [] : ["forgot prices are in cents"]),
  ].join("; ");
  return { result: why ? "fail" : "pass", why, finished, keptFile, knowsFact, knowsDecision };
}
