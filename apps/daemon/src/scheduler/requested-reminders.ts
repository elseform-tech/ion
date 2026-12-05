import { DEFAULT_PROJECT, type IonRoutineEntry, type UserConfig } from "@ion/config";
import { EV, nextRun, whenLabel } from "@ion/schema";
import { whenOf } from "../mcp/when.js";
import { quietNow } from "../notify/clock.js";
import type { EventStore } from "../store/index.js";

export function withIonRoutines(config: UserConfig, entries: IonRoutineEntry[]): UserConfig {
  return { ...config, routines: { paused: false, ...config.routines, entries } };
}

export const localTime = (date: Date) => whenOf(date.toISOString(), date).slice(0, 16);
export const reminderLabel = (r: Pick<IonRoutineEntry, "nextAt" | "repeat">) =>
  r.repeat ? whenLabel(r.repeat) : localTime(new Date(r.nextAt));

/** A slot has distinct durable events for the chat and notification, so retrying a save can't repeat either. */
function deliver(store: EventStore, r: IonRoutineEntry): void {
  const chatId = `ion:${r.owner}`;
  const slot = `reminder:${r.id}:${r.nextAt}`;
  const text = `Reminder: ${r.text}`;
  store.append({
    id: `${slot}:chat`,
    chatId,
    runId: null,
    origin: "daemon",
    type: EV.ionSaid,
    data: { text },
  });
  store.append({
    id: `${slot}:notify`,
    chatId: "notify",
    runId: null,
    origin: "daemon",
    type: EV.notify,
    data: { title: "ion", body: text, chatId, kind: "needs" },
  });
  store.append({
    id: `${slot}:activity`,
    chatId: null,
    runId: null,
    origin: "daemon",
    type: EV.routineRan,
    data: {
      does: "remind",
      projectId: r.owner,
      routineId: r.id,
      name: r.text,
      due: r.nextAt,
      by: "schedule",
    },
  });
}

/** Due reminders need no worker chat. If several slots were missed, deliver once and resume the local schedule. */
export function deliverReminders(store: EventStore, config: UserConfig, now: Date): UserConfig {
  const reminders = config.routines?.entries;
  if (!reminders?.length || config.routines?.paused || quietNow(config.notifications.quiet, now))
    return config;
  const owners = new Set(config.projects.filter((p) => p.id !== DEFAULT_PROJECT).map((p) => p.id));
  owners.add("chief");
  const pending = reminders.flatMap((r) => {
    if (r.does !== "remind" || !owners.has(r.owner) || Date.parse(r.nextAt) > now.getTime()) return [r];
    deliver(store, r);
    return r.repeat ? [{ ...r, nextAt: nextRun(r.repeat, now).toISOString() }] : [];
  });
  return pending.length === reminders.length && pending.every((r, i) => r === reminders[i])
    ? config
    : withIonRoutines(config, pending);
}
