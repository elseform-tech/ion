import type { Billing, ModelCard, TaskEstimate, TokenPrice, UsageWindow } from "@ion/schema";

/** One agent signed in now: how it bills, the windows it reports (none: learned from errors), its limit mark. */
export type Candidate = {
  id: string;
  label: string;
  billing: Billing | null;
  windows: UsageWindow[];
  checkedAt?: string;
  model?: string;
  unavailable?: true;
  tier?: number;
  medianUsd?: number;
  price?: TokenPrice;
  lookup?: true;
  quotaRate?: NonNullable<ModelCard["quotaRate"]>;
  modelReason?: string;
  inFlight?: number;
  /** Until when it's limited (ISO), or null. */
  limitedUntil: string | null;
  /** The limit didn't say when it resets: ion's guess, so it may be free again (it's tried, last). */
  limitGuessed?: boolean;
};

/** What the chat is: your agent order, and what fits it. */
export type Task = {
  /** Your agent order (Settings → Agents), best first; agents not in it come after. */
  order: string[];
  now: Date;
  /** The agent you picked: it always wins. */
  picked?: string;
  /** The project's own agent. */
  project?: string;
  /** The work needs ion's deep model. */
  deep?: boolean;
  lookup?: boolean;
  delegation?: boolean;
  /** ion's deep model's agent: kept for deep work. */
  deepAgent?: string;
  /** What this task usually takes on each agent, from your past chats (none: too few to say). */
  estimate?: Record<string, TaskEstimate>;
  /** Agents you marked "Avoid unless I ask" (the user, 2026-11-24): never picked here. */
  avoid?: string[];
  /** Agents that come after every other (Claude Code: saved), unless one is all that's left. */
  last?: string[];
};

/** The agent, and why in one line ("On Codex — Claude Code is near its limit"); null when you picked it. */
export type Pick = { agent: string | null; reason: string | null };

/** A window this full is near its end: another agent goes first. */
const NEAR_PERCENT = 80;

const currentWindows = (c: Candidate, now: Date) => {
  if (c.checkedAt && now.getTime() - Date.parse(c.checkedAt) > 30 * 60_000) return [];
  return c.windows.filter(
    (w) =>
      (!w.model || w.model === c.model) &&
      (!w.provider || c.model?.startsWith(w.provider + "/")) &&
      (w.resetsAt === null || Date.parse(w.resetsAt) > now.getTime()),
  );
};
const isNear = (c: Candidate, now: Date) => currentWindows(c, now).some((w) => w.usedPercent >= NEAR_PERCENT);

/** The task usually takes more of a window than the agent has left (the high end of its estimate). */
const tooBig = (c: Candidate, t: Task) => {
  const e = t.estimate?.[c.id];
  if (e?.unit !== "percent") return false;
  const needed = e.high * (1 + (c.inFlight ?? 0));
  return currentWindows(c, t.now).some((w) => w.name === e.window && needed > 100 - w.usedPercent);
};
const limited = (c: Candidate, now: Date) =>
  (!!c.limitedUntil && Date.parse(c.limitedUntil) > now.getTime() && !c.limitGuessed) ||
  currentWindows(c, now).some((w) => w.status === "limited");
const fits = (c: Candidate, t: Task) => (t.deep && c.id === t.deepAgent) || c.id === t.project;
/** The deep model's agent is kept for deep work, unless you put it first in your order (or it's the project's). */
const kept = (c: Candidate, t: Task) =>
  !t.deep && c.id === t.deepAgent && c.id !== t.project && t.order[0] !== c.id;

/** Where an agent is in your order (one not in it after all that are). */
const rank = (c: Candidate, t: Task) => {
  const i = t.order.indexOf(c.id);
  return i < 0 ? t.order.length : i;
};

/** What you'd expect first: what fits, then your order. */
const expected = (c: Candidate, t: Task): number[] => [fits(c, t) ? 0 : 1, rank(c, t)];

const strength = (c: Candidate, t: Task) => (t.delegation && t.deep && (c.tier ?? 0) < 80 ? 1 : 0);

const headroom = (c: Candidate, t: Task) => {
  if (!t.delegation) return 0;
  const windows = currentWindows(c, t.now);
  if (!windows.length) return 0;
  return Math.min(
    ...windows.map((w) => {
      const hours = w.resetsAt ? (Date.parse(w.resetsAt) - t.now.getTime()) / 3_600_000 : 1;
      return (100 - w.usedPercent) / (1 + Math.log1p(hours));
    }),
  );
};

/**
 * Best first: room left (a guessed limit is tried last; a task that usually takes more than an agent's window has left
 * goes elsewhere), what fits, the deep model's agent kept back, subscription
 * and free before api, then your order.
 */
const weight = (c: Candidate, t: Task): number[] => [
  strength(c, t),
  t.last?.includes(c.id) ? 1 : 0,
  isNear(c, t.now) || c.limitGuessed || tooBig(c, t) ? 1 : 0,
  fits(c, t) ? 0 : 1,
  currentWindows(c, t.now).length ? 0 : 1,
  kept(c, t) ? 1 : 0,
  c.billing === "api" ? 1 : 0,
  c.inFlight ?? 0,
  t.delegation ? (c.medianUsd ?? Number.POSITIVE_INFINITY) : 0,
  -headroom(c, t),
  rank(c, t),
];

const byWeight = (w: (c: Candidate) => number[]) => (a: Candidate, b: Candidate) => {
  const [x, y] = [w(a), w(b)];
  const i = x.findIndex((v, k) => v !== y[k]);
  return i < 0 ? 0 : x[i]! - y[i]!;
};

/** Why `top` (the one you'd expect) wasn't picked, in a few words. */
function passedOver(top: Candidate, pick: Candidate, t: Task): string {
  if (strength(top, t) > strength(pick, t)) return "the adapter rates this model for harder work";
  if (limited(top, t.now)) return `${top.label} hit its limit`;
  if (isNear(top, t.now)) return `${top.label} is near its limit`;
  if (tooBig(top, t)) return `${top.label} has too little left for this`;
  if (top.limitGuessed) return `${top.label} may still be at its limit`;
  if (currentWindows(pick, t.now).length && !currentWindows(top, t.now).length)
    return `${top.label} has no recent usage info`;
  return delegationReason(top, pick, t) ?? ordinaryReason(top, t);
}

function delegationReason(top: Candidate, pick: Candidate, t: Task): string | undefined {
  if (!t.delegation) return undefined;
  if ((top.inFlight ?? 0) > (pick.inFlight ?? 0)) return "fewer chats waiting";
  if (pick.medianUsd !== undefined && top.medianUsd !== undefined && pick.medianUsd < top.medianUsd)
    return "lower measured cost";
  if (pick.medianUsd !== undefined && top.medianUsd === undefined) return "a measured cost is available";
  if (headroom(pick, t) > headroom(top, t)) return "more room left";
  return undefined;
}

function ordinaryReason(top: Candidate, t: Task): string {
  if (kept(top, t)) return `${top.label} is kept for deep work`;
  if (top.billing === "api") return `${top.label} is paid per use`;
  if (t.avoid?.includes(top.id)) return `you avoid ${top.label}`;
  if (t.last?.includes(top.id)) return `${top.label} is saved for last`;
  return "ready for this chat";
}

/** Why the agent that was expected anyway fits. */
function fitsBecause(c: Candidate, t: Task): string {
  if (t.deep && c.id === t.deepAgent) return "deep work";
  if (c.id === t.project) return "this project's agent";
  return c.billing === "free" ? "free and enough for this" : "first in your order";
}

const eligible = (c: Candidate, t: Task) =>
  !c.unavailable &&
  !limited(c, t.now) &&
  !t.avoid?.includes(c.id) &&
  (!t.delegation || (strength(c, t) === 0 && !tooBig(c, t)));

/** Compare rates only when they use the same units and neither token rate is higher. */
function lowerRates(pick: TokenPrice, other: TokenPrice): boolean {
  return (
    !!pick.allowance === !!other.allowance &&
    pick.input <= other.input &&
    pick.output <= other.output &&
    (pick.input < other.input || pick.output < other.output)
  );
}

function workerReason(pick: Candidate, other: Candidate, t: Task): string | undefined {
  if (!eligible(other, t)) return limited(other, t.now) ? "the other model hit its limit" : "fits the work";
  if (isNear(pick, t.now) !== isNear(other, t.now))
    return isNear(other, t.now) ? "more quota left" : undefined;
  if (t.lookup && pick.lookup !== other.lookup)
    return pick.lookup ? "a lighter model fits this lookup" : undefined;
  return workerCostReason(pick, other);
}

function workerCostReason(pick: Candidate, other: Candidate): string | undefined {
  if (pick.quotaRate && other.quotaRate && pick.quotaRate !== other.quotaRate)
    return pick.quotaRate === "standard" ? "same model at the standard quota rate" : undefined;
  if (pick.price && other.price && lowerRates(pick.price, other.price))
    return pick.price.allowance ? "lower allowance rates" : "lower token rates";
  if (pick.medianUsd !== undefined && other.medianUsd !== undefined && pick.medianUsd < other.medianUsd)
    return "lower measured cost";
  return undefined;
}

/** A rated lookup model can handle a bounded lookup. Other models must meet the default tier. */
export function pickWorker(defaultModel: Candidate, alternatives: Candidate[], t: Task): Candidate {
  const minimum = t.deep
    ? Math.max(80, defaultModel.tier ?? 0)
    : (defaultModel.tier ?? Number.POSITIVE_INFINITY);
  let pick = { ...defaultModel };
  for (const candidate of alternatives) {
    const fits = (t.lookup && candidate.lookup) || (candidate.tier ?? 0) >= minimum;
    if (!fits || !eligible(candidate, t)) continue;
    const modelReason = workerReason(candidate, pick, t);
    if (modelReason) pick = { ...candidate, modelReason };
    else if (eligible(pick, t)) pick.modelReason ??= workerReason(pick, candidate, t);
  }
  return { ...pick, modelReason: pick.modelReason ?? "no proven saving on another model" };
}

/**
 * The agent a chat goes on when you picked none: never a limited one (one limited only by ion's guess is tried after
 * the rest); then one with room in its windows, what fits (the project's agent, ion's deep model's for deep work,
 * which is kept otherwise), your order, and subscription or free before api. With the reason in one line.
 */
export function pickAgent(candidates: Candidate[], t: Task): Pick {
  if (t.picked) return { agent: t.picked, reason: null };
  const open = candidates.filter((c) => eligible(c, t)).sort(byWeight((c) => weight(c, t)));
  const pick = open[0];
  if (!pick) return { agent: null, reason: "No agent is free" };
  const top = [...candidates].sort(byWeight((c) => expected(c, t)))[0]!;
  // Only a guessed limit left: it's a try, and the line says so (Plan 21 Task 6 tour).
  const tried = pick.limitedUntil ? "it may be back from its limit; no other agent is free" : null;
  const why = tried ?? (top.id === pick.id ? fitsBecause(pick, t) : passedOver(top, pick, t));
  return { agent: pick.id, reason: `On ${pick.label} — ${why}` };
}
