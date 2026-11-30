import { EV, type IonEvent } from "@ion/schema";

type D = Record<string, unknown>;
const dataOf = (e: IonEvent) => e.data as D;

/** A message of yours that starts a task: not ion's brief on a move, a plugin's follow-up, nor your answer's wording. */
const asked = (e: IonEvent) =>
  e.type === EV.messageSent && dataOf(e).handoff !== true && !dataOf(e).plugin && !dataOf(e).answers;

/**
 * What Auto's judge weighs as your request on a run that goes on after ion moved a chat to another agent or back
 * after a wait (Plan 26 Grok follow-up, 2026-11-30: a moved chat's judge had none, so a harmless read was asked). The
 * request the run before was given, when ion has it; else the one a move since your last message kept on its line;
 * else, in your own chat, your last message (an ion thread's first message is its ion's brief: none there, stricter).
 * The judge gets it as it gets any run's request, as labelled data.
 */
export function movedRequest(events: IonEvent[], o: { had?: string | null; byIon: boolean }): string {
  if (o.had) return o.had;
  const since = events.slice(Math.max(0, events.findLastIndex(asked)));
  const kept = since.findLast((e) => e.type === EV.chatHandoff && typeof dataOf(e).request === "string");
  const request = kept ? String(dataOf(kept).request) : "";
  if (request || o.byIon) return request;
  return String(dataOf(events.findLast(asked) ?? ({ data: {} } as IonEvent)).text ?? "");
}
