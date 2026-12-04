import type { RoutineEntry } from "@ion/config";
import { EV, type IonEvent, routineTriggerOf } from "@ion/schema";
import { endedOnLimit } from "../runs/limit-end.js";
import type { Db, EventStore } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { type RoutineCursor, routinesView } from "../views/routines.js";

const EVENT_FLOOR_MS = 15 * 60_000;
const CHAT_RESULTS = [EV.runFinished];

type RoutineKey = { projectId: string; routine: RoutineEntry };

/** Watches local chat outcomes. The cursor is recorded before dispatch, so a restart never repeats a claim. */
export class EventRoutines {
  constructor(private readonly d: { store: EventStore; db: Db }) {}

  /** Start listening from now, without replaying past chats or events that arrived while paused. */
  hold(key: RoutineKey): void {
    const last = this.d.store.read({ types: CHAT_RESULTS, limit: 1, newest: true })[0];
    const cursor = this.cursor(key);
    const afterId = last?.id ?? null;
    if (cursor?.when === key.routine.when && cursor.afterId === afterId) return;
    this.save(key, { when: key.routine.when, afterId, attemptedAt: cursor?.attemptedAt ?? null });
  }

  claim(key: RoutineKey, now: Date): string | null {
    const trigger = routineTriggerOf(key.routine.when);
    const cursor = this.cursor(key);
    if (!trigger || cursor?.when !== key.routine.when) {
      this.hold(key);
      return null;
    }
    const events = this.d.store.read({
      types: CHAT_RESULTS,
      ...(cursor.afterId ? { afterId: cursor.afterId } : {}),
      limit: 500,
    });
    const last = events.at(-1);
    if (!last) return null;
    const allowed = !cursor.attemptedAt || now.getTime() - Date.parse(cursor.attemptedAt) >= EVENT_FLOOR_MS;
    const source = allowed ? this.match(events, key.projectId, trigger) : undefined;
    this.save(key, {
      ...cursor,
      afterId: last.id,
      attemptedAt: source ? now.toISOString() : cursor.attemptedAt,
    });
    return source?.id ?? null;
  }

  private match(events: IonEvent[], projectId: string, status: string): IonEvent | undefined {
    const chats = new Set(
      chatsView
        .list(this.d.db)
        .filter((chat) => chat.projectId === projectId && !chat.by && !chat.notRemembered)
        .map((chat) => chat.chatId),
    );
    return events.findLast(
      (e) =>
        e.origin === "daemon" &&
        e.chatId &&
        chats.has(e.chatId) &&
        (e.data as { status: string }).status === status &&
        (status !== "failed" || !endedOnLimit(this.d.store, e.runId)),
    );
  }

  private cursor({ projectId, routine }: RoutineKey): RoutineCursor | null {
    return routinesView.cursor(this.d.db, projectId, routine.id);
  }

  private save({ projectId, routine }: RoutineKey, cursor: RoutineCursor): void {
    this.d.store.append({
      chatId: null,
      runId: null,
      origin: "daemon",
      type: EV.routineCursor,
      data: { projectId, routineId: routine.id, ...cursor },
    });
  }
}
