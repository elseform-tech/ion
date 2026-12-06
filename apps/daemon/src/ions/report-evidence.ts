import { EV, type IonCard } from "@ion/schema";
import type { EventStore } from "../store/index.js";

/** The agent's last whole reply and each file its chat changed. */
export function workerReportEvidence(
  store: EventStore,
  chatId: string,
): { reply: string; changed: string[] } {
  const events = store.read({ chatId });
  const reply = events.findLast((e) => e.type === EV.messageCompleted && e.origin === "adapter");
  const paths = events
    .filter((e) => e.type === EV.fileChanged)
    .map((e) => String((e.data as { path?: unknown }).path ?? ""));
  return {
    reply: String((reply?.data as { text?: unknown } | undefined)?.text ?? ""),
    changed: [...new Set(paths)].filter(Boolean),
  };
}

/** A chief handoff is kept on the card, including after the daemon restarts. */
export function chiefHasWorker(store: EventStore, chatId: string): boolean {
  return store.read({ chatId: "ion:chief", types: [EV.ionSaid] }).some((e) => {
    const card = (e.data as { card?: IonCard }).card;
    return card?.kind === "threads" && card.threads.some((t) => t.chatId === chatId);
  });
}
