import { randomUUID } from "node:crypto";
import { DEFAULT_PROJECT, loadUserConfig, type IonRoutineEntry, saveUserConfig } from "@ion/config";
import { type IonRoutineInfo, nextRun, parseWhen, stripControl, whenLabel, whenText } from "@ion/schema";
import { UserError } from "../api/errors.js";
import { whenOf } from "../mcp/when.js";
import { withIonRoutines } from "./requested-reminders.js";

export const localTime = (date: Date) => whenOf(date.toISOString(), date).slice(0, 16);
export const ROUTINE_WHEN =
  "Use local YYYY-MM-DD HH:MM, in Nm (minutes), daily HH:MM, weekdays HH:MM, mon HH:MM through sun HH:MM, or every Nh.";

function schedule(when: string, now: Date): Pick<IonRoutineEntry, "nextAt" | "repeat"> {
  const parsed = parseWhen(when);
  if (parsed) {
    const repeat = whenText(parsed);
    return { repeat, nextAt: nextRun(repeat, now).toISOString() };
  }
  const inMinutes = /^in ([1-9]\d{0,5})m$/.exec(when);
  const local = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(when) ? new Date(when.replace(" ", "T")) : null;
  if (local && Number.isFinite(local.getTime()) && localTime(local) === when && local > now) {
    return { nextAt: local.toISOString() };
  }
  if (inMinutes) {
    return { nextAt: new Date(now.getTime() + Number(inMinutes[1]) * 60_000).toISOString() };
  }
  throw new UserError(`Pick a time in the future. ${ROUTINE_WHEN}`);
}

export const reminderLabel = (r: IonRoutineEntry) =>
  r.repeat ? whenLabel(r.repeat) : localTime(new Date(r.nextAt));

export type RoutineAccess = { owner: string; configFile: string; projects?: () => string[] };

function routinesFor(access: RoutineAccess) {
  const { config, error } = loadUserConfig(access.configFile);
  if (error) throw new UserError("Can't read the config");
  const ionId = access.owner;
  const granted = access.projects?.();
  const owners = config.projects
    .filter((p) => p.id !== DEFAULT_PROJECT && (!granted || granted.includes(p.id)))
    .filter((p) => (ionId === "chief" ? p.shareWithIon !== false : p.id === ionId))
    .map((p) => p.id);
  if (ionId !== "chief" && !owners.includes(ionId)) throw new UserError("Not allowed");
  const all = config.routines?.entries ?? [];
  const visible = all.filter((r) => r.owner === ionId || (ionId === "chief" && owners.includes(r.owner)));
  const find = (id: string) => {
    const r = visible.find((entry) => entry.id === id);
    if (!r) throw new UserError("Can't find that reminder");
    return r;
  };
  return {
    all,
    visible,
    work: () =>
      config.projects
        .filter((p) => owners.includes(p.id))
        .flatMap((p) =>
          (p.routines ?? []).map(
            (r): IonRoutineInfo => ({
              id: `${p.id}/${r.id}`,
              owner: p.id,
              does: "work",
              name: r.name,
              text: r.text,
              repeat: r.when,
              on: r.on,
            }),
          ),
        ),
    find,
    paused: config.routines?.paused === true,
    save: (reminders: IonRoutineEntry[]) =>
      saveUserConfig(access.configFile, withIonRoutines(config, reminders)),
  };
}

export function listIonRoutines(access: RoutineAccess): { paused: boolean; routines: IonRoutineInfo[] } {
  const { visible, work, paused } = routinesFor(access);
  return { paused, routines: [...visible, ...work()] };
}

function reminderText(value?: string): string {
  const text = stripControl(value ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!text || text.length > 300) throw new UserError("Enter a reminder of up to 300 characters");
  return text;
}

function sameDue(
  r: IonRoutineEntry,
  dates: Pick<IonRoutineEntry, "nextAt" | "repeat">,
  when: string,
): boolean {
  if (r.repeat || dates.repeat) return r.repeat === dates.repeat;
  if (when.startsWith("in ")) return Math.abs(Date.parse(r.nextAt) - Date.parse(dates.nextAt)) < 60_000;
  return r.nextAt === dates.nextAt;
}

export function saveIonRoutine(
  access: RoutineAccess,
  input: { routineId?: string; text?: string; when: string },
): IonRoutineEntry {
  const state = routinesFor(access);
  const old = input.routineId ? state.find(input.routineId) : undefined;
  const dates = schedule(input.when, new Date());
  const text = reminderText(input.text ?? old?.text);
  const owner = old?.owner ?? access.owner;
  if (!old) {
    const duplicate = state.all.find(
      (r) => r.owner === owner && r.text === text && sameDue(r, dates, input.when),
    );
    if (duplicate) return duplicate;
  }
  const id = old?.id ?? `routine_${randomUUID().replaceAll("-", "")}`;
  const r = { id, owner, text, does: "remind" as const, ...dates };
  state.save(old ? state.all.map((entry) => (entry.id === id ? r : entry)) : [...state.all, r]);
  return r;
}

export function stopIonRoutine(access: RoutineAccess, id: string): IonRoutineEntry {
  const { all, find, save } = routinesFor(access);
  const r = find(id);
  save(all.filter((entry) => entry.id !== id));
  return r;
}
