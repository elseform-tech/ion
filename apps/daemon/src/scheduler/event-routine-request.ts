import type { ProjectEntry, RoutineEntry } from "@ion/config";
import { routineTriggerOf } from "@ion/schema";
import { UserError } from "../api/errors.js";
import type { RoutineAccess } from "./ion-routines.js";

const words = (value: string) =>
  ` ${value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

export function projectNamedIn(project: ProjectEntry, request: string): boolean {
  const spoken = words(request);
  return [project.id, project.name].some((name) => name && spoken.includes(words(name)));
}

const CHAT_EVENTS = {
  failed: String.raw`(?:failed chats?|chats?[- ](?:has |have )?fail(?:s|ed)?)`,
  done: String.raw`(?:finished chats?|chats?[- ](?:has |have )?(?:(?:finish(?:es|ed)?|completes?)(?: successfully)?|succeeds?))`,
};

type EventWork = {
  brief: string;
  routine?: { id: string; all: readonly RoutineEntry[] };
  acceptedOffer?: boolean;
  endedWithPeriod?: boolean;
};
type WorkProject = { project: ProjectEntry; projects: ProjectEntry[] };

const normalizeName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
const labelledNames = (label: string, names: (string | undefined)[]) =>
  names.flatMap((name) =>
    name ? [name, `the ${name}`, `${name} ${label}`, `the ${name} ${label}`].map(normalizeName) : [],
  );
const qualifierNames = (project: ProjectEntry) => labelledNames("project", [project.id, project.name]);

const QUOTED_TEXT = /(?<![\p{L}\p{N}])(["'\x60])(?:\\[^\r\n]|(?!\1)[^\\\r\n])*\1/gu;
const EVENT_CLAUSE_TOKENS = new RegExp(QUOTED_TEXT.source + String.raw`|\.(?=\s|$)|[!?;]`, "gu");

function eventClauses(text: string): { text: string; endedWithPeriod: boolean }[] {
  const clauses: { text: string; endedWithPeriod: boolean }[] = [];
  let start = 0;
  for (const match of text.matchAll(EVENT_CLAUSE_TOKENS)) {
    if (match[1]) continue;
    clauses.push({ text: text.slice(start, match.index), endedWithPeriod: match[0] === "." });
    start = match.index + 1;
  }
  clauses.push({ text: text.slice(start), endedWithPeriod: false });
  return clauses;
}

/** An event-triggered worker needs an explicit chat event and a work request in the same clause. */
export function checkWorkTrigger(
  when: string,
  access: Pick<RoutineAccess, "request" | "acceptedOffer">,
  work: EventWork,
  target: WorkProject,
): void {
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
    const qualifier = normalizeName(name);
    return (
      projectNames.includes(qualifier) &&
      !target.projects.some(
        (other) => other.id !== target.project.id && qualifierNames(other).includes(qualifier),
      )
    );
  };
  const approves = (text: string, acceptedOffer = false) =>
    !hold.test(text) &&
    eventClauses(text).some(({ text, endedWithPeriod }) =>
      workAskedFor(text, event, { ...work, acceptedOffer, endedWithPeriod }, matchesProject),
    );
  const approved = approves(access.request ?? "") || approves(access.acceptedOffer?.() ?? "", true);
  if (!approved) {
    const condition = trigger === "failed" ? "a chat fails" : "a chat finishes";
    throw new UserError(
      `I can't schedule this on the requested event. Ask the user before starting work when ${condition}.`,
    );
  }
}

const commandOf = (subject: string) => /^([`'"])([^\r\n]+)\1\.?$/.exec(subject)?.[2] ?? subject;

function namesRoutine(subject: string, routine: NonNullable<EventWork["routine"]>): boolean {
  const exact = normalizeName(commandOf(subject));
  const [match, other] = routine.all.filter((r) => labelledNames("routine", [r.id, r.name]).includes(exact));
  return match?.id === routine.id && !other;
}

function workMatches(action: string, verb: string, work: EventWork): boolean {
  const subject = action.slice(verb.length).trim();
  if (work.routine && /^(?:run|start|schedule|reschedule|move)$/i.test(verb)) {
    return namesRoutine(subject, work.routine);
  }
  const brief = work.brief.trim();
  if (!words(brief).startsWith(words(verb))) return false;
  if (/^run$/i.test(verb) || /^[`'"‘’“”.\/~]/.test(subject)) {
    const briefCommand = brief.slice(verb.length).trim();
    return (
      commandOf(subject) === commandOf(briefCommand) ||
      (work.endedWithPeriod === true && !/^[`'"]/.test(subject) && briefCommand === `${subject}.`)
    );
  }
  return !work.routine || words(brief).startsWith(words(action));
}

function eventAction(
  part: string,
  event: RegExp,
  matchesProject: (name: string) => boolean,
  retiming: boolean,
): string | null {
  const match = event.exec(part.replace(QUOTED_TEXT, (quoted) => "\0".repeat(quoted.length)));
  if (!match || (match.groups?.project && !matchesProject(match.groups.project))) return null;
  const lead = part
    .slice(0, match.index)
    .trim()
    .replace(/^please\b[\s,]*/i, "");
  const leadingScope = /^in\s+([^,\s][^,]*),$/i.exec(lead);
  if (leadingScope && !matchesProject(leadingScope[1]!)) return null;
  const beforeEvent = leadingScope ? "" : lead;
  const afterEvent = part.slice(match.index + match[0].length);
  const scope = /^[\s,:(—–-]+in\b([^,:)]*)[,:)]?/i.exec(afterEvent);
  if (scope && !matchesProject(scope[1]!)) return null;
  const tail = afterEvent.slice(scope?.[0].length ?? 0).replace(/^[\s,:]+/, "");
  if (beforeEvent && tail) return null;
  const leadAction = retiming ? beforeEvent.replace(/\s(?:for|to)$/i, "") : beforeEvent;
  return `${leadAction} ${tail}`;
}

function workAskedFor(
  part: string,
  event: RegExp,
  expected: EventWork,
  matchesProject: (name: string) => boolean,
): boolean {
  const request = eventAction(part, event, matchesProject, !!expected.routine);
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
  const endedWithPeriod =
    expected.endedWithPeriod === true && beforeNotice === action && part.trimEnd().endsWith(work.trimEnd());
  const verb = /^(\p{L}[\p{L}-]+)\s+[`'"‘’“”.\/~]*[\p{L}\p{N}]/iu.exec(work)?.[1];
  const nonAction = /^(?:do not|don['’]t|never|what|who|why|where|when|how|if|is|it|that|there|we|you|i)\b/i;
  const stop = /\b(?:do not|don['’]t|never) (?:run|start|schedule|create)\b/i;
  const question =
    /(?:^(?:should|can|could|would)|\b(?:if|whether) (?:you can|this would|it can|it['’]s possible))\b/i;
  return (
    !!verb &&
    workMatches(work, verb, { ...expected, endedWithPeriod }) &&
    !nonAction.test(work) &&
    !question.test(action) &&
    !stop.test(action)
  );
}
