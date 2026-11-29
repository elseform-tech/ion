import { EV, type HarnessInfo } from "@ion/schema";
import type { EventStore } from "../store/index.js";
import type { KnownAgents } from "./ready.js";

/**
 * Whether the agent's own (live) list no longer has this model; false when it does, or when ion has no live list to
 * tell by (its built-in one, or nothing read yet).
 */
export const notOffered = (info: HarnessInfo | undefined, model: string | undefined): model is string =>
  !!model && !!info?.modelsLive && info.models.length > 0 && !info.models.some((m) => m.id === model);

/** How long a model's name and the whole line may be (the chat line's own limit is 200). */
const MODEL_MAX = 80;
const LINE_MAX = 200;
const clamp = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * What the chat (or Settings) says, once: "<model> isn't offered by <agent> any more"; the name and the line clamped
 * (commit security review, 2026-11-29: a long name made a line the chat refused, failing the ask).
 */
const goneLine = (model: string, agent: string): string =>
  clamp(`${clamp(model, MODEL_MAX)} isn't offered by ${agent} any more`, LINE_MAX);

/** Whether one of the chat's runs on this agent was asked with this model. */
function ranOn(store: EventStore, chatId: string | null, harness: string, model: string): boolean {
  if (!chatId) return false;
  return store
    .read({ chatId, types: [EV.runQueued] })
    .some(
      (e) => (e.data as { harness?: string; model?: string }).harness === harness && e.data.model === model,
    );
}

/**
 * A model the agent no longer offers (the user, 2026-11-29: no silent switch, no failed message): one the chat ran on
 * before, or one a setting named for a chat an ion starts. The run goes on the agent's default, and the chat says so in
 * one line, once (before your message: it explains the run's model); a chat an ion is starting says it in the log. A
 * new name the agent never listed is still refused as unknown (a typo).
 */
export async function withoutGone<A extends { model?: string }>(
  d: { store: EventStore; agents?: KnownAgents },
  c: { chatId: string | null; harness: string; byIon: boolean },
  args: A,
): Promise<A> {
  const model = args.model;
  if (!model || !d.agents) return args;
  if (!c.byIon && !ranOn(d.store, c.chatId, c.harness, model)) return args;
  const info = await d.agents.known(c.harness).catch(() => undefined);
  if (!info || !notOffered(info, model)) return args;
  if (c.chatId) sayGone(d.store, { chatId: c.chatId, text: goneLine(model, info.label), harness: c.harness });
  else sayOnce(`A chat ion starts: ${goneLine(model, info.label)}; it uses its default`);
  // The run names the model it runs on, the agent's default, so the chat's pill and events show the change even when
  // its line couldn't be kept (commit review, 2026-11-29); an agent with no named default runs on its own.
  const rest = { ...args };
  delete rest.model;
  return info.defaultModel ? { ...rest, model: info.defaultModel } : rest;
}

/** The chat's one line, said once per chat and model; a line the chat refuses is logged, never failing the ask. */
function sayGone(store: EventStore, l: { chatId: string; text: string; harness: string }) {
  try {
    const said = store
      .read({ chatId: l.chatId, types: [EV.chatHandoff] })
      .some((e) => e.data.text === l.text);
    if (said) return;
    append(store, l.chatId, { kind: "model", text: l.text, to: l.harness });
  } catch {
    // One plain line without the name, then the log (commit review, 2026-11-29).
    try {
      append(store, l.chatId, {
        kind: "model",
        text: "Its model isn't offered any more: on its default",
        to: l.harness,
      });
    } catch (e) {
      console.warn(`A model no longer offered: the chat's line wasn't kept (${(e as Error).message})`);
    }
  }
}

const append = (store: EventStore, chatId: string, data: Record<string, unknown>) =>
  store.append({ chatId, runId: null, origin: "daemon", type: EV.chatHandoff, data });

/** What ion said of models no longer offered, once each (the daemon's log). */
const saidOwn = new Set<string>();
const sayOnce = (line: string) => {
  if (!saidOwn.has(line)) console.warn(line);
  saidOwn.add(line);
};

/**
 * The model one of ion's own settings names (Ions think with, the judge), or null (the agent's default) when its agent
 * no longer offers it, said once in the log (the user, 2026-11-29: no silent switch). Settings says it too.
 */
export async function offeredOr(
  known: ((id: string) => Promise<HarnessInfo | undefined>) | undefined,
  o: { harness: string; model: string | null; what: string },
): Promise<string | null> {
  if (!o.model || !known) return o.model;
  const info = await known(o.harness).catch(() => undefined);
  if (!info || !notOffered(info, o.model)) return o.model;
  sayOnce(`${o.what}: ${goneLine(o.model, info.label)}; it uses its default`);
  return null;
}
