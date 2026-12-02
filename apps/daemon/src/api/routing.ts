import { DEFAULT_PROJECT, loadUserConfig, type UserConfig } from "@ion/config";
import { type Candidate, pickAgent } from "@ion/policy";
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

/** Your agent order (Settings → Agents), every agent ion knows: handoff targets, routing, an ion's chats. */
export const orderIn = (configFile: string): string[] =>
  agentOrder(loadUserConfig(configFile).config.routing.order);

/**
 * The agent a message goes on when you picked none and Automatic found none: `own` (the chat's) while it's ready, even if you
 * set it to Avoid, else the first ready in your order that you don't avoid (PR #36 final review, 2026-11-24). The send and the estimate
 * before it both ask this (brain-avoid fix review, 2026-11-28). None: undefined.
 */
export function usualAgent(configFile: string, ready: string[], own: string | null): string | undefined {
  const c = loadUserConfig(configFile).config;
  // Your own chat stays on its agent even when you later set it to Avoid (the user, 2026-11-28: you own your work).
  if (own && ready.includes(own)) return own;
  return defaultAgent(notAvoided(ready, c), null, orderIn(configFile));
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
  const brain = getHarness(h.id)?.adapter.brain;
  return h.models.map((m) => {
    const tier = (brain?.model ?? h.defaultModel) === m.id ? brain?.rank : undefined;
    const cost = costs.get(`${h.id}:${m.id}`);
    const windows = usage.windows
      .filter((w) => (!w.model || w.model === m.id) && (!w.provider || m.id.startsWith(w.provider + "/")))
      .map((w) => ({ ...w, model: undefined }));
    const quota = fullest({ ...usage, windows }, now);
    return {
      ...m,
      ...(tier === undefined ? {} : { tier }),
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
};
type Route = { harness: string; model?: string; reason: string; estimate?: TaskEstimate };

function routeCandidates(usage: AgentUsage[], o: RouteOpts, now: Date, deep: boolean): Candidate[] {
  const rows = usageView.agents(o.db, now);
  const runs = o.thread
    ? runsView.rows(o.db).filter((r) => r.status === "running" || r.status === "queued")
    : [];
  return usage.map((u) => {
    const model = modelFor(u, o.defaults?.get(u.harness), deep);
    return {
      id: u.harness,
      label: u.label,
      billing: u.billing,
      windows: u.windows,
      limitedUntil: u.limitedUntil,
      inFlight: runs.filter((r) => r.harness === u.harness).length,
      ...(model?.id ? { model: model.id } : {}),
      ...(model?.tier === undefined ? {} : { tier: model.tier }),
      ...(model?.medianUsd === undefined ? {} : { medianUsd: model.medianUsd }),
      ...(u.checkedAt ? { checkedAt: u.checkedAt } : {}),
      ...(rows[u.harness]?.limitGuessed ? { limitGuessed: true } : {}),
    };
  });
}
function modelFor(u: AgentUsage, fallback: string | undefined, deep: boolean): ModelCard | undefined {
  const models = u.models ?? [];
  const strongest = deep ? models.find((m) => (m.tier ?? 0) >= 80) : undefined;
  return (
    strongest ??
    models.find((m) => m.id === fallback) ??
    (fallback ? { id: fallback, label: fallback } : undefined)
  );
}

/** The agent Automatic saves for last (the user's standing rule): picked only when it's all that's left. */
const SAVED = ["claude-code"];

/**
 * Automatic (the user, 2026-11-24: Pick by usage, always on): the agent a chat you (or an ion) picked none for goes
 * on, and why in one line; null when no agent is free (ion's usual default applies). Ready, not limited, with room in
 * its windows ("verify, don't guess": headroom only from the windows an agent reports; one limited only by ion's guess
 * is tried, last), free or subscription before pay-per-use, Claude Code last unless it's the only one, never one you
 * avoid, along "Prefer in this order" when you set one. `estimate`: what the request usually takes on the agent picked.
 */
export function routeBy(c: UserConfig, usage: AgentUsage[], o: RouteOpts): Route | null {
  const now = o.now ?? new Date();
  const deep = !!o.thread && (o.effort === "high" || o.effort === "max");
  const candidates = routeCandidates(usage, o, now, deep);
  // A task that usually takes more of an agent's window than it has left goes on another (the user, 2026-11-22).
  const estimate = estimates(o.db, usage, {
    projectId: o.projectId ?? DEFAULT_PROJECT,
    ...(o.text ? { text: o.text } : {}),
  });
  const avoid = Object.entries(c.agents ?? {})
    .filter(([, a]) => a?.avoid)
    .map(([id]) => id);
  const r = pickAgent(candidates, {
    order: agentOrder(c.routing.order),
    now,
    estimate,
    avoid,
    last: SAVED,
    deep,
    delegation: o.thread === true,
  });
  if (!r.agent || !r.reason) return null;
  const model = candidates.find((candidate) => candidate.id === r.agent)?.model;
  const route = delegationLine({ harness: r.agent, reason: r.reason }, usage, o.thread ? model : undefined);
  const mine = estimate[r.agent];
  return { ...route, ...(mine ? { estimate: mine } : {}) };
}

function delegationLine(route: Route, usage: AgentUsage[], model?: string): Route {
  if (!model) return route;
  const card = usage.find((u) => u.harness === route.harness)?.models?.find((m) => m.id === model);
  return {
    ...route,
    model,
    reason: card ? `${route.reason} · ${modelCardText(card)}`.slice(0, 200) : route.reason,
  };
}

/** Automatic for a chat, from the agents ion knows now. */
export async function routed(
  d: { db: Db; configFile: string },
  known: () => Promise<HarnessInfo[]>,
  o: { projectId?: string; effort?: EffortLevel; text?: string; thread?: boolean },
): Promise<Route | null> {
  const c = loadUserConfig(d.configFile).config;
  const infos = await known();
  const defaults = new Map(infos.flatMap((h) => (h.defaultModel ? [[h.id, h.defaultModel] as const] : [])));
  return routeBy(c, await usageNow(d, infos), { db: d.db, ...o, defaults });
}
