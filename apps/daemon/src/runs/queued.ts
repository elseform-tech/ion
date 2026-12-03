import { EV } from "@ion/schema";
import type { createRunQueue } from "../scheduler/index.js";
import type { EventStore } from "../store/index.js";

/**
 * How a run came: started by an ion, a handoff, the agent Pick by usage picked; `ions`: it's ion's own work (it
 * waits for one of ion's slots).
 */
export type How = { by?: "ion"; handoff?: true; routed?: string; ions?: boolean };

/**
 * What a run is asked with besides its args. `request`: what the judge treats as your request, when the message
 * isn't yours as typed. `routed`: Pick by usage picked the agent, and why ("On Codex — Claude Code is near its limit").
 */
export type AskOpts = {
  request?: string;
  shown?: string;
  answers?: string;
  by?: "ion";
  title?: string;
  handoff?: true;
  /** "Pick up where you left off" (ion chief's resume of a stalled chat). */
  resume?: true;
  routed?: string;
  /** A Stop hook's follow-up, and its place in the row (Plan 24 Task 4). */
  followUp?: number;
  /** The message is a plugin's hook's, not yours (stored so: never read as yours). */
  plugin?: { name: string; hook: "Stop" };
};

type Queue = ReturnType<typeof createRunQueue>;

/** Why a chat ion starts now would wait ("Waiting — 4 ion chats running"), or undefined when a slot is free. */
export function waitLine(queue: Queue): string | undefined {
  if (!queue.full()) return undefined;
  const n = queue.running();
  return `Waiting — ${n} ion ${n === 1 ? "chat" : "chats"} running`;
}

/**
 * How this run came. The user, 2026-11-22: only ion's own work waits for one of its slots, and says why: chats ion
 * starts (its threads, routines), and a handoff or a wait going on inside one of its threads (review of bf69fe1,
 * 2026-11-23), or a resume ion chief offered there (Task 3 re-review, 2026-11-23). Yours start at once.
 */
export const howOf = (o: AskOpts, inIonThread: boolean): How => ({
  ...{ by: o.by, handoff: o.handoff, routed: o.routed },
  ions: o.by === "ion" || ((!!o.handoff || !!o.resume) && inIonThread),
});

/** After your message: why Pick by usage picked the agent (one line), then the run queued (and why it waits). */
export function queuedLines(
  store: EventStore,
  /** `model`, `effort`: what the run was asked with (only those named are stored). */
  r: { chatId: string; runId: string; access: string; harness: string; model?: string; effort?: string },
  how: { routed?: string; waiting?: string },
): void {
  const { chatId, runId } = r;
  if (how.routed) {
    const line = { kind: "routed", text: how.routed, to: r.harness };
    store.append({ chatId, runId: null, origin: "daemon", type: EV.chatHandoff, data: line });
  }
  // Its agent too: the chat shows the agent the queued run will use, before it starts.
  const asked = { ...(r.model ? { model: r.model } : {}), ...(r.effort ? { effort: r.effort } : {}) };
  const queued = {
    access: r.access,
    harness: r.harness,
    ...asked,
    ...(how.routed ? { reason: how.routed } : {}),
    ...(how.waiting ? { waiting: how.waiting } : {}),
  };
  store.append({ chatId, runId, origin: "daemon", type: EV.runQueued, data: queued });
}

/** Your message as stored (`message.sent`): its text, and only the marks it has. */
export function sentData(m: {
  text: string;
  shown: string | undefined;
  answers: string | undefined;
  handoff: true | undefined;
  plugin: AskOpts["plugin"] | undefined;
}) {
  return {
    text: m.text,
    ...(m.shown ? { shown: m.shown } : {}),
    ...(m.answers ? { answers: m.answers } : {}),
    ...(m.handoff ? { handoff: m.handoff } : {}),
    ...(m.plugin ? { plugin: m.plugin } : {}),
  };
}

/** What a run takes of how it was asked: the request the judge sees, and whether it's a Stop hook's follow-up. */
export const launchOpts = (o: AskOpts): { request?: string; followUp?: true } => ({
  ...(o.request !== undefined ? { request: o.request } : {}),
  ...(o.followUp ? { followUp: true as const } : {}),
});
