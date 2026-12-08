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

/** A draft can finish without a visible reply, including when a briefing is discarded. */
export function completeBriefing(
  store: EventStore | null,
  draft: { text: string; turnId: string | undefined; unavailable: boolean },
) {
  if (draft.turnId && store)
    store.append({
      chatId: "ion:chief",
      runId: draft.turnId,
      origin: "daemon",
      type: EV.ionTurnEnded,
      data: {},
    });
  if (draft.unavailable) throw new Error("Chief did not receive a reply");
  return draft;
}
