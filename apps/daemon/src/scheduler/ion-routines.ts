import { randomUUID } from "node:crypto";
import {
  addRoutine,
  DEFAULT_PROJECT,
  loadUserConfig,
  type IonRoutineEntry,
  removeRoutine,
  type RoutineEntry,
  saveUserConfig,
  updateRoutine,
  type UserConfig,
} from "@ion/config";
import {
  type IonRoutineInfo,
  nextRun,
  oneTimeOf,
  parseWhen,
  routineTriggerOf,
  stripControl,
  whenLabel,
  whenText,
} from "@ion/schema";
import { changeConfig } from "../api/settings.js";
import { UserError } from "../api/errors.js";
import type { Confirm } from "../ions/confirms.js";
import { localTime, reminderLabel, withIonRoutines } from "./requested-reminders.js";
import { type SavedSchedule, withUndo } from "./routine-undo.js";

export { localTime, reminderLabel } from "./requested-reminders.js";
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

export type RoutineAccess = {
  owner: string;
  configFile: string;
  projects?: () => string[];
  routineProject?: string;
  request?: string;
  hold?: (projectId: string, id: string) => void;
  authorize?: (projectId: string, request: string, brief: string) => string | null;
  created?: (schedule: SavedSchedule) => void;
  confirmReport?: (proposal: Confirm) => void;
};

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
    if (!r || all.some((entry) => entry.id === id && entry !== r))
      throw new UserError("Can't find that reminder");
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

function matchingRoutine(all: IonRoutineEntry[], target: Omit<IonRoutineEntry, "id">, when: string) {
  return all.find(
    (r) =>
      r.owner === target.owner &&
      r.does === target.does &&
      r.text === target.text &&
      sameDue(r, target, when),
  );
}

type ScheduleInput = { routineId?: string; text?: string; when: string };

const REMINDER_REQUEST = /^(?:please[\s,]+)?(?:remind me\b|every\b)/i;
const DAY_REPEAT = /\bevery\s+(\w+)\s+days?\b/i;
const DAILY_FALLBACK =
  /[,;]\s*(?:but|otherwise)\s+(?:daily|every day) at (\d{1,2})(?::(\d{2}))? (?:is fine|works for me|is okay)(?=$|[.!?;])/i;
const MULTI_DAY_WORDS = new Set([
  "other",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
]);

/** An explicit multi-day repeat is unsupported. An alternative needs authorization in the request. */
function checkReminderRepeat(when: string, request = ""): void {
  const text = request.trim();
  if (!REMINDER_REQUEST.test(text)) return;
  const repeat = DAY_REPEAT.exec(text);
  if (!repeat) return;
  const count = repeat[1]?.toLowerCase();
  if (!count || !(Number(count) >= 2 || MULTI_DAY_WORDS.has(count))) return;
  if (!acceptsDailyFallback(when, text.slice(repeat.index + repeat[0].length)))
    throw new UserError(
      "I can't repeat reminders every few days. Ask the user before choosing a different schedule.",
    );
}

function acceptsDailyFallback(when: string, text: string): boolean {
  const fallback = DAILY_FALLBACK.exec(text);
  const chosen = parseWhen(when);
  return (
    !!fallback &&
    chosen?.kind === "daily" &&
    chosen.hour === Number(fallback[1]) &&
    chosen.minute === Number(fallback[2] ?? 0)
  );
}

function routineDraft(
  access: RoutineAccess,
  input: ScheduleInput,
  does: IonRoutineEntry["does"],
  old?: IonRoutineEntry,
): IonRoutineEntry {
  return {
    id: old?.id ?? `routine_${randomUUID().replaceAll("-", "")}`,
    owner: old?.owner ?? access.owner,
    does: old?.does ?? does,
    text: reminderText(input.text ?? old?.text),
    ...schedule(input.when, new Date()),
  };
}

export function saveIonRoutine(
  access: RoutineAccess,
  input: ScheduleInput,
  does: IonRoutineEntry["does"] = "remind",
): IonRoutineEntry {
  if (!input.routineId && does === "remind") checkReminderRepeat(input.when, access.request);
  const state = routinesFor(access);
  const old = input.routineId ? state.find(input.routineId) : undefined;
  const reminder = routineDraft(access, input, does, old);
  const { id, owner } = reminder;
  const created = reminder.does === "remind" ? access.created : undefined;
  const duplicate = old ? undefined : matchingRoutine(state.all, reminder, input.when);
  if (duplicate) {
    created?.({ does: "remind", owner, routine: duplicate });
    return duplicate;
  }
  const r = !old && created ? withUndo({ does: "remind", owner, routine: reminder }, access.owner) : reminder;
  state.save(old ? state.all.map((entry) => (entry.id === id ? r : entry)) : [...state.all, r]);
  created?.({ does: "remind", owner, routine: r });
  return r;
}

type ReportInput = { when: string; text?: string; projectId?: string; routineId?: string };

function currentReport(access: RoutineAccess, id: string): IonRoutineEntry {
  const { all } = routinesFor(access);
  const [report, duplicate] = all.filter((r) => r.id === id);
  if (!report || duplicate || report.does !== "report" || report.owner !== access.owner)
    throw new UserError("That report has changed");
  return report;
}

export function proposeIonReport(access: RoutineAccess, input: ReportInput): string {
  if (input.projectId !== undefined && input.projectId !== access.owner)
    throw new UserError("Ask that ion in its own chat");
  if (!access.request?.trim() || !access.confirmReport)
    throw new UserError("Ask the user to confirm this report and schedule first.");
  const old = input.routineId ? currentReport(access, input.routineId) : undefined;
  const text = reminderText(old?.text ?? input.text);
  const dates = schedule(input.when, new Date());
  const when = input.when.startsWith("in ")
    ? `in ${input.when.slice(3, -1)} min after Save`
    : reminderLabel(dates);
  access.confirmReport({
    question: `${old ? "Move" : "Schedule"} report “${text}” · ${when}?`,
    yes: "Save",
    act: async () => {
      if (old) {
        const current = currentReport(access, old.id);
        if (
          current.text !== old.text ||
          current.repeat !== old.repeat ||
          (!old.repeat && current.nextAt !== old.nextAt)
        )
          throw new UserError("That report has changed");
      }
      const saved = saveIonRoutine(access, { ...input, text }, "report");
      return `Report scheduled · ${reminderLabel(saved)} · ${saved.text}`;
    },
  });
  return "Asked the user to save the report schedule.";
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
  if (routineTriggerOf(when)) return when;
  const next = schedule(when, new Date());
  return next.repeat ?? `once ${next.nextAt}`;
};

const CHAT_EVENTS = {
  failed: String.raw`(?:failed chats?|chats?[- ](?:has |have )?fail(?:s|ed)?)`,
  done: String.raw`(?:finished chats?|chats?[- ](?:has |have )?(?:finish(?:es|ed)?|completes?|succeeds?))`,
};

/** An event-triggered worker needs an explicit chat event and a work request in the same clause. */
function checkWorkTrigger(when: string, request: string): void {
  const trigger = routineTriggerOf(when);
  if (!trigger) return;
  // ponytail: explicit English chat-event requests; other wording can use a separate confirmed schedule.
  const event = new RegExp(
    String.raw`\b(?:when(?:ever)?|after|on|once) (?:[\w-]+ ){0,4}${CHAT_EVENTS[trigger]}\b`,
    "i",
  );
  const hold = /\b(?:do not|don['’]t|never) (?:run|start|schedule|create) (?:it|this(?: routine)?)\b/i;
  const approved = !hold.test(request) && request.split(/[.!?;]/).some((part) => workAskedFor(part, event));
  if (!approved) {
    const condition = trigger === "failed" ? "a chat fails" : "a chat finishes";
    throw new UserError(
      `I can't schedule this on the requested event. Ask the user before starting work when ${condition}.`,
    );
  }
}

function workAskedFor(part: string, event: RegExp): boolean {
  const match = event.exec(part);
  if (!match) return false;
  const action = `${part.slice(0, match.index)} ${part.slice(match.index + match[0].length)}`;
  const work = /\b(?:run|review|inspect|test|check|fix|audit|summari[sz]e|update|prepare|start)\b/i.exec(
    action,
  );
  const alertAt = action.search(/\b(?:remind me|notify me|alert me|tell me|let me know)\b/i);
  const stop = /\b(?:do not|don't|never) (?:run|start|schedule|create)\b/i;
  const question = /\b(?:if|whether) (?:you can|this would|it can|it['’]s possible)\b/i;
  return !!work && (alertAt < 0 || work.index < alertAt) && !stop.test(action) && !question.test(action);
}

export function addWorkRoutine(
  access: RoutineAccess,
  input: { projectId?: string; name: string; text: string; when: string },
) {
  const owner = projectForWork(access, input.projectId);
  if (!access.request?.trim()) throw new UserError("Ask for the routine in chat first");
  const refusal = access.authorize?.(owner, access.request, input.text);
  if (refusal) throw new UserError(refusal);
  const when = workWhen(input.when);
  checkWorkTrigger(when, access.request);
  let scheduled: RoutineEntry | undefined;
  let created = false;
  changeConfig(access.configFile, (config) => {
    const list = config.projects.find((p) => p.id === owner)?.routines ?? [];
    const at = oneTimeOf(when);
    const sameWhen = (previous: string) =>
      previous === when ||
      (input.when.startsWith("in ") && at && Math.abs(Number(at) - Number(oneTimeOf(previous))) < 60_000);
    const existing = list.find(
      (r) => r.on && r.name === input.name.trim() && r.text === input.text.trim() && sameWhen(r.when),
    );
    if (existing) {
      scheduled = existing;
      return config;
    }
    const added = addRoutine(config, owner, { ...input, when, request: access.request });
    created = true;
    scheduled = access.created
      ? withUndo({ does: "work", owner, routine: added.routine }, access.owner)
      : added.routine;
    return scheduled.ionUndo ? withWorkReceipt(added.config, owner, [...list, scheduled]) : added.config;
  });
  if (scheduled && created) access.hold?.(owner, scheduled.id);
  if (scheduled?.ionUndo) access.created?.({ does: "work", owner, routine: scheduled });
  return `${owner} · ${whenLabel(when)} · ${input.name}`;
}

function withWorkReceipt(config: UserConfig, owner: string, routines: RoutineEntry[]) {
  return {
    ...config,
    projects: config.projects.map((p) => (p.id === owner ? { ...p, routines } : p)),
  };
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
  if (schedule !== work.repeat) checkWorkTrigger(schedule, access.request ?? "");
  changeConfig(access.configFile, (config) =>
    updateRoutine(config, work.owner, routineId, { when: schedule, skip: null }),
  );
  access.hold?.(work.owner, routineId);
  return `${work.owner} · ${whenLabel(schedule)} · ${work.name}`;
}
