import { randomUUID } from "node:crypto";
import {
  addRoutine,
  DEFAULT_PROJECT,
  loadUserConfig,
  type IonRoutineEntry,
  type ProjectEntry,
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
import { tracesTo } from "../ions/trace.js";

import { checkReminderRepeat } from "./reminder-cadence.js";
import { localTime, reminderLabel, withIonRoutines } from "./requested-reminders.js";
import { type SavedSchedule, withUndo } from "./routine-undo.js";

export { localTime, reminderLabel } from "./requested-reminders.js";
export const ROUTINE_WHEN =
  "For a weekly schedule, use one three-letter day and time such as mon 09:00 for Mondays. Other options are local YYYY-MM-DD HH:MM, in Nm (minutes), daily HH:MM, weekdays HH:MM, and every Nh (1–23 hours).";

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
  acceptedOffer?: () => string | undefined;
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
  const state = routinesFor(access);
  const old = input.routineId ? state.find(input.routineId) : undefined;
  const reminder = routineDraft(access, input, does, old);
  if (!old && does === "remind") checkReminderRepeat(access.request, { ...reminder, when: input.when });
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

function projectForWork(access: RoutineAccess, explicit?: string) {
  const selected = access.owner === "chief" ? access.routineProject : access.owner;
  const owner = explicit ?? selected;
  if (!owner) throw new UserError("Which project should run this routine?");
  const { owners, projects } = routinesFor(access);
  const project = projects.find((p) => p.id === owner);
  if (!project || !owners.includes(owner)) throw new UserError("Not allowed");
  if (owner !== selected) {
    const request = words(access.request ?? "");
    const named = [owner, project.name].some((name) => name && request.includes(words(name)));
    if (!named) throw new UserError("Which project should run this routine?");
  }
  return { project, projects };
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

type EventWork = { brief: string; routine?: string; acceptedOffer?: boolean };
type WorkProject = { project: ProjectEntry; projects: ProjectEntry[] };

const projectName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
const qualifierNames = (project: ProjectEntry) =>
  [project.id, project.name].flatMap((name) =>
    name ? [name, `the ${name}`, `${name} project`, `the ${name} project`].map(projectName) : [],
  );

/** An event-triggered worker needs an explicit chat event and a work request in the same clause. */
function checkWorkTrigger(when: string, access: RoutineAccess, work: EventWork, target: WorkProject): void {
  const trigger = routineTriggerOf(when);
  if (!trigger) return;
  // ponytail: explicit English chat-event requests; other wording can use a separate confirmed schedule.
  const event = new RegExp(
    String.raw`\b(?:when(?:ever)?|after|on|once)\s+(?:(?:a|an|any|each|every|the)\s+)?(?:(?<project>[^,!?;\n]{1,120}?)\s+)?${CHAT_EVENTS[trigger]}\b`,
    "iu",
  );
  const hold = /\b(?:do not|don['’]t|never) (?:run|start|schedule|create) (?:it|this(?: routine)?)\b/i;
  const projectNames = qualifierNames(target.project);
  const matchesProject = (name: string) => {
    const qualifier = projectName(name);
    return (
      projectNames.includes(qualifier) &&
      !target.projects.some(
        (other) => other.id !== target.project.id && qualifierNames(other).includes(qualifier),
      )
    );
  };
  const approves = (text: string, acceptedOffer = false) =>
    !hold.test(text) &&
    text
      .split(/\.(?=\s|$)|[!?;]/)
      .some((part) => workAskedFor(part, event, { ...work, acceptedOffer }, matchesProject));
  const approved = approves(access.request ?? "") || approves(access.acceptedOffer?.() ?? "", true);
  if (!approved) {
    const condition = trigger === "failed" ? "a chat fails" : "a chat finishes";
    throw new UserError(
      `I can't schedule this on the requested event. Ask the user before starting work when ${condition}.`,
    );
  }
}

function workMatches(action: string, verb: string, work: EventWork): boolean {
  if (words(work.brief).startsWith(words(verb))) return true;
  if (!work.routine || !/^(?:run|start|schedule|reschedule|move)$/i.test(verb)) return false;
  const subject = action.slice(verb.length).trim();
  return /^(?:it|(?:this|that|the) routine)$/i.test(subject) || tracesTo(subject, [work.routine]);
}

function eventAction(part: string, event: RegExp, matchesProject: (name: string) => boolean): string | null {
  const match = event.exec(part);
  if (!match || (match.groups?.project && !matchesProject(match.groups.project))) return null;
  const beforeEvent = part
    .slice(0, match.index)
    .trim()
    .replace(/^please\b[\s,]*/i, "");
  const afterEvent = part.slice(match.index + match[0].length);
  const scope = /^[\s,:(—–-]+in\b([^,:)]*)[,:)]?/i.exec(afterEvent);
  if (scope && !matchesProject(scope[1]!)) return null;
  const tail = afterEvent.slice(scope?.[0].length ?? 0).replace(/^[\s,:]+/, "");
  if (beforeEvent && tail) return null;
  return `${beforeEvent} ${tail}`;
}

function workAskedFor(
  part: string,
  event: RegExp,
  expected: EventWork,
  matchesProject: (name: string) => boolean,
): boolean {
  const request = eventAction(part, event, matchesProject);
  if (!request) return false;
  const phrase = request
    .replace(/^[\s,]+/, "")
    .replace(/^(?:(?:please|then|also) |(?:can|could|would) you )+/i, "");
  const action = expected.acceptedOffer ? phrase.replace(/^should I /i, "") : phrase;
  const notification =
    /\b(?:(?:remind|notify|alert|tell|ping|message|email) (?:me|us)|let (?:me|us) know)\b/i;
  const send = /\b(?:send|post|publish)(?: [\w-]+){0,4} (?:alert|notification|reminder|message)\b/i;
  const beforeNotice = action.split(notification, 1)[0]!.split(send, 1)[0]!;
  const joined = /(?:,|\b(?:and|then))\s*$/i;
  if (beforeNotice !== action && !joined.test(beforeNotice)) return false;
  const work = beforeNotice.replace(joined, "");
  const verb = /^(\p{L}[\p{L}-]+)\s+[\p{L}\p{N}]/iu.exec(work)?.[1];
  const nonAction = /^(?:do not|don['’]t|never|what|who|why|where|when|how|if|is|it|that|there|we|you|i)\b/i;
  const stop = /\b(?:do not|don['’]t|never) (?:run|start|schedule|create)\b/i;
  const question =
    /(?:^(?:should|can|could|would)|\b(?:if|whether) (?:you can|this would|it can|it['’]s possible))\b/i;
  return (
    !!verb &&
    workMatches(work, verb, expected) &&
    !nonAction.test(work) &&
    !question.test(action) &&
    !stop.test(action)
  );
}

export function addWorkRoutine(
  access: RoutineAccess,
  input: { projectId?: string; name: string; text: string; when: string },
) {
  const target = projectForWork(access, input.projectId);
  const owner = target.project.id;
  if (!access.request?.trim()) throw new UserError("Ask for the routine in chat first");
  const refusal = access.authorize?.(owner, access.request, input.text);
  if (refusal) throw new UserError(refusal);
  const when = workWhen(input.when);
  checkWorkTrigger(when, access, { brief: input.text }, target);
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
  const { work: list, projects } = routinesFor(access);
  const work = list().find((r) => r.id === id);
  const project = projects.find((p) => p.id === work?.owner);
  if (!work || work.does !== "work" || !project) throw new UserError("Can't find that routine");
  const routineId = id.slice(work.owner.length + 1);
  if (!when) {
    changeConfig(access.configFile, (config) => removeRoutine(config, work.owner, routineId));
    return `${work.owner} · ${work.name}`;
  }
  const schedule = workWhen(when);
  if (schedule !== work.repeat)
    checkWorkTrigger(schedule, access, { brief: work.text, routine: work.name }, { project, projects });
  changeConfig(access.configFile, (config) =>
    updateRoutine(config, work.owner, routineId, { when: schedule, skip: null }),
  );
  access.hold?.(work.owner, routineId);
  return `${work.owner} · ${whenLabel(schedule)} · ${work.name}`;
}
