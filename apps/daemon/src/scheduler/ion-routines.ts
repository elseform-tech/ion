import { randomUUID } from "node:crypto";
import {
  addRoutine,
  DEFAULT_PROJECT,
  loadUserConfig,
  type IonRoutineEntry,
  removeRoutine,
  saveUserConfig,
  updateRoutine,
} from "@ion/config";
import {
  type IonRoutineInfo,
  nextRun,
  oneTimeOf,
  parseWhen,
  stripControl,
  whenLabel,
  whenText,
} from "@ion/schema";
import { changeConfig } from "../api/settings.js";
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

export type RoutineAccess = {
  owner: string;
  configFile: string;
  projects?: () => string[];
  routineProject?: string;
  request?: string;
  hold?: (projectId: string, id: string) => void;
  authorize?: (projectId: string, request: string, brief: string) => string | null;
  authorizeReport?: (request: string, text: string, when: string) => string | null;
};

export function requireReportAuthority(
  access: RoutineAccess,
  input: { owner: string; text: string; when: string },
): void {
  if (input.owner !== access.owner) throw new UserError("Ask that ion in its own chat");
  if (!access.request?.trim() || !access.authorizeReport)
    throw new UserError("Ask the user to confirm this report and schedule first.");
  const why = access.authorizeReport(access.request, input.text, input.when);
  if (why) throw new UserError(why);
}

/** Expected slots in a week. A one-time entry has no recurring slots. */
function frequency(repeat: string | undefined): number {
  const schedule = parseWhen(repeat ?? "");
  switch (schedule?.kind) {
    case "hours":
      return 7 * Math.ceil(24 / schedule.every);
    case "daily":
      return 7;
    case "weekdays":
      return 5;
    case "weekly":
      return 1;
    default:
      return 0;
  }
}

function checkReportExpansion(
  access: RoutineAccess,
  old: IonRoutineEntry | undefined,
  when: string,
  repeat: string | undefined,
): void {
  if (old?.does === "report" && access.authorizeReport && frequency(repeat) > frequency(old.repeat))
    requireReportAuthority(access, { owner: old.owner, text: old.text, when });
}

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
    owners,
    projects: config.projects,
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
  does: IonRoutineEntry["does"] = "remind",
): IonRoutineEntry {
  const state = routinesFor(access);
  const old = input.routineId ? state.find(input.routineId) : undefined;
  const dates = schedule(input.when, new Date());
  const text = reminderText(input.text ?? old?.text);
  const owner = old?.owner ?? access.owner;
  const kind = old?.does ?? does;
  checkReportExpansion(access, old, input.when, dates.repeat);
  if (!old) {
    const duplicate = state.all.find(
      (r) => r.owner === owner && r.does === kind && r.text === text && sameDue(r, dates, input.when),
    );
    if (duplicate) return duplicate;
  }
  const id = old?.id ?? `routine_${randomUUID().replaceAll("-", "")}`;
  const r = { id, owner, text, does: kind, ...dates };
  state.save(old ? state.all.map((entry) => (entry.id === id ? r : entry)) : [...state.all, r]);
  return r;
}

export function stopIonRoutine(access: RoutineAccess, id: string): IonRoutineEntry {
  const { all, find, save } = routinesFor(access);
  const r = find(id);
  save(all.filter((entry) => entry.id !== id));
  return r;
}

const words = (value: string) =>
  ` ${value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

function projectForWork(access: RoutineAccess, explicit?: string): string {
  const selected = access.owner === "chief" ? access.routineProject : access.owner;
  const owner = explicit ?? selected;
  if (!owner) throw new UserError("Which project should run this routine?");
  const { owners, projects } = routinesFor(access);
  if (!owners.includes(owner)) throw new UserError("Not allowed");
  if (owner !== selected) {
    const project = projects.find((p) => p.id === owner);
    const request = words(access.request ?? "");
    const named = [owner, project?.name].some((name) => name && request.includes(words(name)));
    if (!named) throw new UserError("Which project should run this routine?");
  }
  return owner;
}

const workWhen = (when: string) => {
  const next = schedule(when, new Date());
  return next.repeat ?? `once ${next.nextAt}`;
};

export function addWorkRoutine(
  access: RoutineAccess,
  input: { projectId?: string; name: string; text: string; when: string },
) {
  const owner = projectForWork(access, input.projectId);
  if (!access.request?.trim()) throw new UserError("Ask for the routine in chat first");
  const refusal = access.authorize?.(owner, access.request, input.text);
  if (refusal) throw new UserError(refusal);
  const when = workWhen(input.when);
  let id = "";
  changeConfig(access.configFile, (config) => {
    const list = config.projects.find((p) => p.id === owner)?.routines ?? [];
    const at = oneTimeOf(when);
    const sameWhen = (previous: string) =>
      previous === when ||
      (input.when.startsWith("in ") && at && Math.abs(Number(at) - Number(oneTimeOf(previous))) < 60_000);
    const existing = list.find(
      (r) => r.on && r.name === input.name.trim() && r.text === input.text.trim() && sameWhen(r.when),
    );
    if (existing) return config;
    const added = addRoutine(config, owner, { ...input, when, request: access.request });
    id = added.routine.id;
    return added.config;
  });
  if (id) access.hold?.(owner, id);
  return `${owner} · ${whenLabel(when)} · ${input.name}`;
}

export function changeWorkRoutine(access: RoutineAccess, id: string, when?: string): string {
  const work = routinesFor(access)
    .work()
    .find((r) => r.id === id);
  if (!work || work.does !== "work") throw new UserError("Can't find that routine");
  const routineId = id.slice(work.owner.length + 1);
  if (!when) {
    changeConfig(access.configFile, (config) => removeRoutine(config, work.owner, routineId));
    return `${work.owner} · ${work.name}`;
  }
  const schedule = workWhen(when);
  changeConfig(access.configFile, (config) =>
    updateRoutine(config, work.owner, routineId, { when: schedule, skip: null }),
  );
  access.hold?.(work.owner, routineId);
  return `${work.owner} · ${whenLabel(schedule)} · ${work.name}`;
}
