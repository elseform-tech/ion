import { type EffortLevel as Effort, EV, type HarnessInfo } from "@ion/schema";
import { loadUserConfig } from "@ion/config";
import { agentOrder, byPreference, listedHarnessIds } from "../adapters/registry.js";
import type { Db, EventStore } from "../store/index.js";
import { needsView } from "../views/needs.js";
import { queueView } from "../views/queue.js";
import { type ChatsPick, chatsPick, projectAgent } from "./brain.js";

/**
 * What you asked an ion to run a chat on, checked against the agent's sign-in (the user, 2026-11-24): why not, in
 * one line the ion passes on ("Codex can't use x with this sign-in: it has a, b"), or null.
 */
export async function refusedPick(
  agent: ((id: string) => Promise<HarnessInfo | undefined>) | undefined,
  asked: ChatsPick,
): Promise<string | null> {
  if (!asked.harness) return null;
  // Live check, 2026-11-24: an ion asked for "grok"; an unknown agent says which there are.
  // Only agents the app lists (security scan, 2026-11-24).
  const ids = listedHarnessIds();
  if (!ids.includes(asked.harness)) return `No agent called ${asked.harness}: use one of ${ids.join(", ")}`;
  const h = await agent?.(asked.harness).catch(() => undefined);
  const label = h?.label ?? asked.harness;
  if (!h?.installed || !h.signedIn) return `${label} isn't signed in`;
  if (!asked.model || h.models.some((m) => m.id === asked.model)) return null;
  return `${label} can't use ${asked.model} with this sign-in: it has ${h.models.map((m) => m.id).join(", ")}`;
}

type Picked<P> = { pick: P; route: { harness: string; reason: string } | null };

/**
 * A thread's agent when ion knows it isn't signed in: the next ready one in your order that you don't avoid, with why
 * (Plan 26 Task 3g, 2026-11-30: a routine started on a signed-out agent anyway and failed). Unknown or none ready: as
 * picked (its run says why).
 */
export async function signedInPick<P extends { harness?: string; model?: string }>(
  t: Picked<P>,
  d: { agents?: () => Promise<HarnessInfo[]>; configFile: string },
): Promise<Picked<P>> {
  const all = t.pick.harness ? ((await d.agents?.().catch(() => [])) ?? []) : [];
  const was = all.find((x) => x.id === t.pick.harness);
  if (!was || was.signedIn) return t;
  const c = loadUserConfig(d.configFile).config;
  const ready = all.filter((x) => x.installed && x.signedIn).map((x) => x.id);
  const to = byPreference(ready, agentOrder(c.routing.order)).find((id) => !c.agents?.[id]?.avoid);
  if (!to) return t;
  // Its model was the other agent's: the new one runs on its own default.
  const pick: { harness?: string; model?: string } = { ...t.pick, harness: to };
  delete pick.model;
  return {
    pick: pick as P,
    route: { harness: to, reason: `${was.label} isn't signed in` },
  };
}

export type RouteWorker = (
  projectId: string,
  o: { effort?: Effort; text?: string },
) => Promise<{ harness: string; model?: string; reason: string } | { why: string } | null>;

/**
 * A thread's agent, model and effort (the user, 2026-11-24): what you asked for this chat through the ion, else the
 * project's own, else "Chats ions start run on" (chatsPick); none set, Automatic picks the agent (with why), else
 * the project's ion's usual one.
 */
export async function workerChoice(
  d: Parameters<typeof projectAgent>[0] & { route?: RouteWorker },
  projectId: string,
  o: { effort?: Effort; asked: ChatsPick },
  text: string,
) {
  const pick = chatsPick(loadUserConfig(d.configFile).config, projectId, o.asked);
  const effort = o.effort ?? pick.effort;
  if (pick.harness) return { pick: { ...pick, ...(effort ? { effort } : {}) }, route: null };
  const route =
    (await d.route?.(projectId, { text, ...(effort ? { effort } : {}) }).catch(() => ({
      why: "No agent is available for this chat",
    }))) ?? null;
  if (route && "why" in route) return { pick, route: null, blocked: route.why };
  const harness = route?.harness ?? (await projectAgent(d, projectId));
  return {
    pick: {
      ...(harness ? { harness } : {}),
      ...(route?.model ? { model: route.model } : {}),
      ...(effort ? { effort } : {}),
    },
    route,
  };
}

/** A follow-up keeps the worker’s agent and waits for existing user input. */
export function workerAgent(
  d: { db: Db; store: EventStore; configFile: string },
  chatId: string,
): { harness: string } | { why: string } {
  if (needsView.open(d.db, chatId, true).length || queueView.waiting(d.db, { chatId }).length)
    return { why: "This chat has a question or message waiting. Handle it there first." };
  const started = d.store.read({ chatId, types: [EV.runStarted], newest: true, limit: 1 })[0];
  const harness = (started?.data as { harness?: string } | undefined)?.harness;
  if (!harness) return { why: "That worker hasn't started yet" };
  if (loadUserConfig(d.configFile).config.agents?.[harness]?.avoid)
    return { why: "The worker's agent is marked Avoid. Open its chat to choose an agent." };
  return { harness };
}
