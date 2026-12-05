import { createHash, randomUUID } from "node:crypto";
import {
  type IonRoutineEntry,
  loadUserConfig,
  type RoutineEntry,
  saveUserConfig,
  type UserConfig,
} from "@ion/config";
import { EV, whenLabel } from "@ion/schema";
import { UserError } from "../api/errors.js";
import type { EventStore } from "../store/index.js";
import { reminderLabel, withIonRoutines } from "./requested-reminders.js";

export type SavedSchedule =
  | { does: "remind"; owner: string; routine: IonRoutineEntry }
  | { does: "work"; owner: string; routine: RoutineEntry };
type Target = Pick<SavedSchedule, "does" | "owner"> & { routineId: string };
type Intent = Target & { undoId: string };
type Deps = { store: EventStore; configFile: string };

const savedId = (id: string) => `routine-saved:${id}`;
const intentId = (id: string) => `routine-undo-intent:${id}`;
const outcomeId = (id: string) => `routine-undo-outcome:${id}`;
const chatOf = (ionId: string) => `ion:${ionId}`;
const unavailable = () => new UserError("This schedule has changed or already ended");

/** Match the saved settings while allowing the scheduler to advance a repeating reminder's delivery cursor. */
function versionOf({ does, owner, routine }: SavedSchedule): string {
  const cursor = does === "remind" && routine.repeat ? "nextAt" : null;
  const fields = Object.entries(routine)
    .filter(([key]) => key !== "ionUndo" && key !== cursor)
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256")
    .update(JSON.stringify([owner, fields]))
    .digest("hex");
}

/** Distinguish this creation from any routine that later reuses the same name or ID. */
export function withUndo<S extends SavedSchedule>(schedule: S, ionId: string) {
  return {
    ...schedule.routine,
    ionUndo: { id: randomUUID(), ionId, version: versionOf(schedule) },
  } as S["routine"];
}

function schedules(config: UserConfig): SavedSchedule[] {
  return [
    ...(config.routines?.entries ?? []).map(
      (routine): SavedSchedule => ({ does: "remind", owner: routine.owner, routine }),
    ),
    ...config.projects.flatMap((p) =>
      (p.routines ?? []).map((routine): SavedSchedule => ({ does: "work", owner: p.id, routine })),
    ),
  ];
}

/** The config can be saved before the matching chat card is written. Its creation marker can replay that card. */
export function noteRoutineSaved(store: EventStore, schedule: SavedSchedule): void {
  const undo = schedule.routine.ionUndo;
  if (!undo || store.get(savedId(undo.id)) || undo.version !== versionOf(schedule)) return;
  const [title, when] =
    schedule.does === "remind"
      ? [schedule.routine.text, reminderLabel(schedule.routine)]
      : [schedule.routine.name, `${schedule.owner} · ${whenLabel(schedule.routine.when)}`];
  store.append({
    id: savedId(undo.id),
    chatId: chatOf(undo.ionId),
    runId: null,
    origin: "daemon",
    type: EV.ionSaid,
    data: { text: `${when} · ${title}`, card: { kind: "routineSaved", undoId: undo.id, title, when } },
  });
}

const matches = (s: SavedSchedule, target: Target) =>
  s.does === target.does && s.owner === target.owner && s.routine.id === target.routineId;

const versionMatches = (s: SavedSchedule, undoId: string, ionId: string) =>
  s.routine.ionUndo?.id === undoId &&
  s.routine.ionUndo.ionId === ionId &&
  s.routine.ionUndo.version === versionOf(s);

function removeSchedule(config: UserConfig, s: SavedSchedule): UserConfig {
  if (s.does === "remind")
    return withIonRoutines(
      config,
      (config.routines?.entries ?? []).filter((r) => r !== s.routine),
    );
  return {
    ...config,
    projects: config.projects.map((p) =>
      p.id === s.owner && p.routines?.includes(s.routine)
        ? { ...p, routines: p.routines.filter((r) => r !== s.routine) }
        : p,
    ),
  };
}

function record(d: Deps, ionId: string, intent: Intent): void {
  d.store.append({
    id: intentId(intent.undoId),
    chatId: chatOf(ionId),
    runId: null,
    origin: "daemon",
    type: EV.routineUndoRequested,
    data: intent,
  });
}

function settle(d: Deps, ionId: string, intent: Intent, config: UserConfig): boolean {
  const [current, another] = schedules(config).filter((s) => matches(s, intent));
  const changed = !!another || (!!current && !versionMatches(current, intent.undoId, ionId));
  if (current && !changed) saveUserConfig(d.configFile, removeSchedule(config, current));
  d.store.append({
    id: outcomeId(intent.undoId),
    chatId: chatOf(ionId),
    runId: null,
    origin: "daemon",
    type: EV.routineUndone,
    data: { undoId: intent.undoId, ...(changed ? { changed: true } : {}) },
  });
  return !changed;
}

function freshIntent(config: UserConfig, ionId: string, undoId: string): Intent {
  const all = schedules(config);
  const candidate = all.find((s) => versionMatches(s, undoId, ionId));
  if (!candidate) throw unavailable();
  const intent: Intent = {
    undoId,
    does: candidate.does,
    owner: candidate.owner,
    routineId: candidate.routine.id,
  };
  if (all.filter((s) => matches(s, intent)).length !== 1) throw unavailable();
  return intent;
}

export function undoRoutine(d: Deps, ionId: string, undoId: string): void {
  const chatId = chatOf(ionId);
  const outcome = d.store.get(outcomeId(undoId));
  if (outcome) {
    if (outcome.chatId === chatId && !(outcome.data as { changed?: boolean }).changed) return;
    throw unavailable();
  }
  const { config, error } = loadUserConfig(d.configFile);
  if (error) throw new UserError("Can't read the config");
  const pending = d.store.get(intentId(undoId));
  if (pending) {
    if (pending.chatId === chatId && settle(d, ionId, pending.data as Intent, config)) return;
    throw unavailable();
  }
  if (d.store.get(savedId(undoId))?.chatId !== chatId) throw unavailable();
  const intent = freshIntent(config, ionId, undoId);
  record(d, ionId, intent);
  settle(d, ionId, intent, config);
}

function recoverUndos(d: Deps): void {
  for (const event of d.store.read({ types: [EV.routineUndoRequested], limit: -1 })) {
    const intent = event.data as Intent;
    const ionId = event.chatId?.slice("ion:".length);
    if (!ionId || d.store.get(outcomeId(intent.undoId))) continue;
    const { config, error } = loadUserConfig(d.configFile);
    if (!error) settle(d, ionId, intent, config);
  }
}

/** Complete only the exact pending action, then restore cards for the schedules still in the config. */
export function recoverRoutineChanges(d: Deps): void {
  try {
    recoverUndos(d);
    const { config, error } = loadUserConfig(d.configFile);
    if (!error) for (const schedule of schedules(config)) noteRoutineSaved(d.store, schedule);
  } catch {
    console.warn("ion: couldn't recover one of the schedule changes");
  }
}
