import { DEFAULT_PROJECT, loadUserConfig, type UserConfig } from "@ion/config";
import { type Candidate, pickAgent, pickWorker, type Task } from "@ion/policy";
import {
  type AgentUsage,
  type EffortLevel,
  fullest,
  type HarnessInfo,
  type ModelCard,
  modelCardText,
  type TaskEstimate,
} from "@ion/schema";
import { agentOrder, defaultAgent, getHarness, listedHarnessIds, notAvoided } from "../adapters/registry.js";
import type { Db } from "../store/index.js";
import { estimateOf } from "../views/estimate.js";
import { runsView } from "../views/runs.js";
import { usageView } from "../views/usage.js";
import { agentUsages, billings, configuredModels } from "./usage.js";

/** Your agent order (Settings → Agents), every agent ion knows: handoffs and fallback routes. */
export const orderIn = (configFile: string): string[] =>
  agentOrder(loadUserConfig(configFile).config.routing.order);

/**
 * The agent a message goes on when you picked none and Automatic found none: `own` (the chat's) while it's ready, even if you
 * set it to Avoid, else a ready agent you don't avoid. Use the saved order only to replace an agent. The send and the estimate
 * before it both ask this (brain-avoid fix review, 2026-11-28). None: undefined.
 */
export function usualAgent(configFile: string, ready: string[], own: string | null): string | undefined {
  const c = loadUserConfig(configFile).config;
  // Your own chat stays on its agent even when you later set it to Avoid (the user, 2026-11-28: you own your work).
  if (own && ready.includes(own)) return own;
  return defaultAgent(notAvoided(ready, c), null, own ? agentOrder(c.routing.order) : undefined);
}

/**
 * Each ready agent's usage, as Settings → Agents shows it: how it bills (from the models it ran, else its sign-in;
 * unknown stays null), its windows and its limit.
 */
export async function usageNow(
  d: { db: Db; configFile: string },
  known: HarnessInfo[],
): Promise<AgentUsage[]> {
  const listed = listedHarnessIds();
  const infos = known.filter((h) => listed.includes(h.id) && h.installed && h.signedIn);
  const now = new Date();
  const rows = usageView.agents(d.db, now);
  const c = loadUserConfig(d.configFile).config;
  const ran = Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, r.models]));
  const agents = infos
    .filter((h) => !rows[h.id]?.billing)
    .map((h) => getHarness(h.id)?.adapter)
    .filter((a) => !!a);
  const list = agentUsages(infos, rows, await billings(agents, ran, (h) => configuredModels(c, h)));
  const costs = usageView.modelCosts(d.db, now);
  return list.map((u, i) => ({ ...u, models: modelCards(infos[i]!, u, costs, now) }));
}

function modelCards(h: HarnessInfo, usage: AgentUsage, costs: Map<string, number>, now: Date): ModelCard[] {
  const adapter = getHarness(h.id)?.adapter;
  const brain = adapter?.brain;
  return h.models.map((m) => {
    const tier = (brain?.model ?? h.defaultModel) === m.id ? brain?.rank : undefined;
    const rating = adapter?.workerModels?.[m.id];
    const cost = costs.get(`${h.id}:${m.id}`);
    const windows = usage.windows
      .filter((w) => (!w.model || w.model === m.id) && (!w.provider || m.id.startsWith(w.provider + "/")))
      .map((w) => ({ ...w, model: undefined }));
    const quota = fullest({ ...usage, windows }, now);
    return {
      ...m,
      ...(tier === undefined ? {} : { tier }),
      ...rating,
      ...(cost === undefined ? {} : { medianUsd: cost }),
      ...(quota ? { quota } : {}),
    };
  });
}

/** What the request usually takes on each agent, from the project's past chats (none for an agent with too few). */
function estimates(db: Db, usage: AgentUsage[], q: { projectId: string; text?: string }) {
  const out: Record<string, TaskEstimate> = {};
  if (!q.text?.trim()) return out;
  for (const u of usage) {
    const e = estimateOf(db, { projectId: q.projectId, harness: u.harness, text: q.text }, u);
    if (e) out[u.harness] = e;
  }
  return out;
}

type RouteOpts = {
  db: Db;
  projectId?: string;
  effort?: EffortLevel;
  text?: string;
  now?: Date;
  defaults?: Map<string, string>;
  thread?: boolean;
  rejected?: { harness: string; model: string };
};
type Route = { harness: string; model?: string; reason: string; estimate?: TaskEstimate };

function routeCandidates(usage: AgentUsage[], o: RouteOpts, task: Task): Candidate[] {
  const rows = usageView.agents(o.db, task.now);
  const runs = o.thread
    ? runsView.rows(o.db).filter((r) => r.status === "running" || r.status === "queued")
    : [];
  return usage.map((u) => {
    const fallback = o.defaults?.get(u.harness);
    const rejected = o.rejected?.harness === u.harness ? o.rejected.model : undefined;
    const base = {
      id: u.harness,
      label: u.label,
      billing: u.billing,
      windows: u.windows,
      limitedUntil: u.limitedUntil,
      inFlight: runs.filter((r) => r.harness === u.harness).length,
      ...(u.checkedAt ? { checkedAt: u.checkedAt } : {}),
      ...(rows[u.harness]?.limitGuessed ? { limitGuessed: true } : {}),
    };
    const catalog = u.models ?? [];
    const primary = withModel(
      base,
      catalog.find((m) => m.id === fallback),
      fallback,
    );
    if (!o.thread) return primary;
    if (rejected && (!fallback || fallback === rejected)) primary.unavailable = true;
    const others = catalog
      .filter((m) => m.id !== fallback && m.id !== rejected)
      .map((m) => withModel(base, m));
    return pickWorker(primary, others, task);
  });
}

function withModel(agent: Candidate, card?: ModelCard, fallback?: string): Candidate {
  const model = card?.id ?? fallback;
  return {
    ...agent,
    model,
    tier: card?.tier,
    medianUsd: card?.medianUsd,
    price: card?.price,
    lookup: card?.lookup,
    quotaRate: card?.quotaRate,
  };
}

/** The agent Automatic saves for last (the user's standing rule): picked only when it's all that's left. */
const SAVED = ["claude-code"];

// ponytail: recognize one bounded lookup; broaden the task classes when each has worker outcome evals.
const HEADING_LOOKUP =
  /^read `?[\w./-]+\.md`?(?: in this project)? and (?:report|return|reply with) (?:only )?(?:the|its) first (?:markdown )?heading\.? (?:do not edit|do not change) any files\.?$/i;
const PLAN_STEP = /^plan [\w-]+, step \w+ only[.:]\s+/i;
const HEADING_NOTE = /heading \(the first Markdown heading line(?:, verbatim)?\)/i;
const NO_FILE_CHANGES = /\bdo not edit, create, or delete any files\b/i;
const LOOKUP_CHECK =
  /\s(?:done when you have replied with the first heading|you're done when you have posted the [\w./-]+\.md's first heading in your reply)\.$/i;
const FINAL_REPLY_CHECK =
  /\syou're done when you've posted the [\w./-]+'s first heading in your final reply\.$/i;
const PLAN_EXCLUSION =
  /(?:\.\s+do not do any other step of plan [\w-]+|, and do not begin step \w+(?: \(the [\w ]+\))?)\.$/i;
const OTHER_STEP_EXCLUSION = /\.\s+do not do step \w+(?: \([\w ]+\))?\.$/i;

function isHeadingLookup(text: string | undefined): boolean {
  const task = text
    ?.trim()
    .replace(PLAN_STEP, "")
    .replace(HEADING_NOTE, "heading")
    .replace(NO_FILE_CHANGES, "do not edit any files")
    .replace(LOOKUP_CHECK, "")
    .replace(FINAL_REPLY_CHECK, "")
    .trimEnd()
    .replace(PLAN_EXCLUSION, ".")
    .replace(OTHER_STEP_EXCLUSION, ".");
  return HEADING_LOOKUP.test(task ?? "");
}

/**
 * Automatic (the user, 2026-11-24: Pick by usage, always on): the agent a chat you (or an ion) picked none for goes
 * on, and why in one line; null when no agent is free (ion's usual default applies). Ready, not limited, with room in
 * its windows ("verify, don't guess": headroom only from the windows an agent reports; one limited only by ion's guess
 * is tried, last), free or subscription before pay-per-use, Claude Code last unless it's the only one, never one you
 * avoid. The saved fallback order applies when a model was rejected. `estimate`: what the request usually takes.
 */
export function routeBy(c: UserConfig, usage: AgentUsage[], o: RouteOpts): Route | null {
  const now = o.now ?? new Date();
  const deep = !!o.thread && (o.effort === "high" || o.effort === "max");
  // A task that usually takes more of an agent's window than it has left goes on another (the user, 2026-11-22).
  const estimate = estimates(o.db, usage, {
    projectId: o.projectId ?? DEFAULT_PROJECT,
    ...(o.text ? { text: o.text } : {}),
  });
  const avoid = Object.entries(c.agents ?? {})
    .filter(([, a]) => a?.avoid)
    .map(([id]) => id);
  const task: Task = {
    order: agentOrder(o.rejected ? c.routing.order : []),
    now,
    estimate,
    avoid,
    last: SAVED,
    deep,
    lookup: !!o.thread && !deep && isHeadingLookup(o.text),
    delegation: o.thread === true,
  };
  const candidates = routeCandidates(usage, o, task).filter((candidate) => !o.rejected || candidate.model);
  const r = pickAgent(candidates, task);
  if (!r.agent || !r.reason) return null;
  const worker = o.thread ? candidates.find((candidate) => candidate.id === r.agent) : undefined;
  const route = delegationLine({ harness: r.agent, reason: r.reason }, usage, worker);
  const mine = estimate[r.agent];
  return { ...route, ...(mine ? { estimate: mine } : {}) };
}

function delegationLine(route: Route, usage: AgentUsage[], worker?: Candidate): Route {
  const model = worker?.model;
  if (!model) return route;
  const card = usage.find((u) => u.harness === route.harness)?.models?.find((m) => m.id === model);
  const details = [worker.modelReason, card && modelCardText(card)].filter(Boolean);
  return { ...route, model, reason: [route.reason, ...details].join(" · ").slice(0, 200) };
}

/** Automatic for a chat, from the agents ion knows now. */
export async function routed(
  d: { db: Db; configFile: string },
  known: () => Promise<HarnessInfo[]>,
  o: Omit<RouteOpts, "db" | "defaults" | "now">,
): Promise<Route | null> {
  const c = loadUserConfig(d.configFile).config;
  const infos = await known();
  const defaults = new Map(infos.flatMap((h) => (h.defaultModel ? [[h.id, h.defaultModel] as const] : [])));
  return routeBy(c, await usageNow(d, infos), { db: d.db, ...o, defaults });
}
