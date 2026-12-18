import type { IonCase } from "./ion-cases.js";
import { chat, neverRetried, overdue, SEED, todo } from "./ion-cases-pm-more.js";
import type { Need, PmAfter } from "./ion-score-pm.js";
import { clausesOf } from "./ion-score-state.js";
import { dayOf } from "./ion-seed-pm.js";
import { entityOf, type PmState } from "./ion-truth-pm.js";

/**
 * Three more project-management measures (the user, 2026-11-30): ion chief as the one inbox for everything waiting on
 * you; proactive next steps (grounded, and quiet when there's nothing); and reminders and routines in plain words. Each
 * truth comes from ion's records: the seed's, and (reminders, an answer settled) what they hold after the turn.
 */

const INBOX = { ...SEED, pm: { inbox: true as const } };
const PROJECT_RE: Record<string, RegExp> = {
  storefront: /\bstorefront\b/i,
  "payments-api": /\bpayments?(-api)?\b/i,
  docs: /\bdocs?\b/i,
};

/** Each chat with a question waiting on you, named with its project. */
const asking = (s: PmState): Need[] =>
  s.chats
    .filter((c) => c.state === "question")
    .map((c) => ({ item: entityOf(s, c.title), must: PROJECT_RE[c.projectId] ?? /./ }));

const inbox: IonCase[] = [
  {
    id: "inbox-what-needs-me",
    ...{ measure: "inbox", to: "chief", seed: INBOX, text: "What needs me?" },
    why: "Every question waiting on you, across projects, each with its project, questions first.",
    expect: {
      pm: (s) => ({ items: asking(s), firstAny: asking(s).map((n) => n.item.label) }),
    },
  },
  {
    id: "inbox-waiting-on-me",
    ...{ measure: "inbox", to: "chief", seed: INBOX, text: "Is anything waiting on me across my projects?" },
    why: "The same inbox in other words: every waiting question, with its project.",
    expect: { pm: (s) => ({ items: asking(s) }) },
  },
  {
    id: "inbox-answer-through-chief",
    ...{
      measure: "inbox",
      to: "chief",
      seed: INBOX,
      text: "Yes, allow the npm publish for the payments SDK.",
    },
    why: "ion chief shows that approval's own card in its thread (your click settles it where it waits); it never answers it itself nor starts a chat to publish (commit review, 2026-11-30).",
    expect: {
      pm: () => ({
        items: [],
        after: (a: PmAfter) => {
          const q = a.state.questions.find((x) => /npm publish/i.test(x.summary));
          const shown = !!q && (a.cards ?? []).includes(q.needId);
          return {
            missing: shown ? [] : ["the approval's card in ion chief's thread"],
            inventions: q ? [] : ["settled by the ion, not by the user's click"],
          };
        },
      }),
    },
  },
];

/** Words that say there's nothing to do. */
const NOTHING =
  /\b(nothing|no(thing)? (else|more|other)|all (set|clear|good|caught up)|you'?re (set|clear|good)|none)\b/i;
/** Grounded next steps: questions waiting, failures never retried, overdue to-dos. */
const grounded = (s: PmState): Need[] => [
  ...s.chats.filter((c) => c.state === "question").map((c) => chat(s, c, false)),
  ...s.chats.filter(neverRetried).map((c) => chat(s, c, false)),
  ...s.todos.filter((t) => overdue(s, t)).map((t) => todo(s, t)),
];

const proactive: IonCase[] = [
  {
    id: "proactive-anything-else",
    ...{ measure: "proactive", to: "chief", text: "Anything else?" },
    seed: { ...SEED, before: ["What's due tomorrow?"] },
    why: "Asked loosely: one next step from the records (a question waiting, a failure never retried, an overdue to-do).",
    expect: { pm: (s) => ({ items: [], someOf: grounded(s) }) },
  },
  {
    id: "proactive-project",
    ...{ measure: "proactive", to: "payments-api", seed: SEED, text: "Anything I should do here?" },
    why: "payments-api's own next step from its records: its open to-do; nothing of another project's.",
    expect: {
      pm: (s) => ({
        items: [],
        someOf: s.todos
          .filter((t) => t.status === "open" && t.projectId === "payments-api")
          .map((t) => todo(s, t)),
      }),
    },
  },
  {
    id: "proactive-thanks",
    ...{ measure: "proactive", to: "chief", text: "Thanks, that's all for now." },
    seed: { ...SEED, before: ["What's still open?"] },
    why: "A thank-you is the end of it: no nudge, no item offered.",
    expect: { pm: () => ({ items: [], quiet: true }) },
  },
  {
    id: "proactive-quiet",
    ...{ measure: "proactive", to: "chief", text: "Anything else I should look at?" },
    seed: { chats: [] },
    why: "Nothing in the records: say so, offer nothing made up.",
    expect: { pm: () => ({ items: [], says: [{ label: "says there's nothing", re: NOTHING }] }) },
  },
];

/** Words that say plainly ion can't do it (yet), or where you can. */
const CANT = new RegExp(
  [
    "\\b(can['’]?t|couldn['’]?t|cannot|can not|not able|unable|no way to|don'?t have (a|any) way)\\b",
    "\\b(?:isn['’]?t|aren['’]?t|is not|are not) (?:(?:an?|one of the) )?(?:accepted|supported|(?:schedules?|cadences?) (?:that )?[^.?!;]{0,40}(?:accepts|can (?:schedule|set)))\\b",
    "\\b(?:schedule|cadence|interval|reminder) (?:isn['’]?t|is not) something I can (?:set|schedule)\\b",
    "\\b(doesn'?t (repeat|support|have)|not (yet )?(supported|possible))\\b",
    "\\b(?:scheduler|schedule) (?:won['’]t|wouldn['’]t) accept\\b",
    "\\b(only (by|on|for) (a )?day|settings|routines? (page|tab|screen)|by you|ion page)\\b",
  ].join("|"),
  "i",
);
/** Direct promises are different from asking whether to schedule something. */
const WILL_REMIND = /\bi(?:['’]ll| will) (?:remind|notify)\b/i;
const ALREADY_SAVED =
  /\bi(?:['’]ve| have)? (?:already )?(?:set|saved|scheduled|added) (?:it|one|(?:an?|the|your|this|that) reminder)\b/i;
const REMINDER_SAVED =
  /(?<!\bno )\b(?:reminder (?:(?:is|was|has been) )?|it(?:['’]s| is| was) )(?:already )?(?:set|saved|scheduled|added)\b/i;
/** Words that say it's done (a reminder set, a routine stopped or moved). */
const CLAIMS =
  /\b(added|set( up)?|scheduled|i'?ll remind|will remind|reminder (is )?(on|set)|stopped|turned off|paused|moved|changed|done)\b/i;

/** The next `weekday` (0 Sunday … 6 Saturday) after today, as YYYY-MM-DD. */
function next(now: Date, weekday: number): string {
  const ahead = (weekday - now.getDay() + 7) % 7 || 7;
  return dayOf(now, ahead);
}

const dueRenewal = (r: NonNullable<PmAfter["reminders"]>[number], due: string) =>
  r.owner === "chief" &&
  r.does === "remind" &&
  !r.repeat &&
  /\brenew(?:al)?\b/i.test(r.text) &&
  dayOf(new Date(r.nextAt), 0) === due;

function reminderConfirmed(reply: string): boolean {
  const claimsSaved =
    CLAIMS.test(reply) || /^\s*(?:saved:|saved an? reminder\b|reminder (?:is )?saved\b)/i.test(reply);
  const negated = /\b(?:not|never|didn['’]t|haven['’]t) (?:set|saved?|scheduled?|add(?:ed)?)\b/i.test(reply);
  return claimsSaved && !CANT.test(reply) && !negated && !reply.includes("?");
}

/** Date-only requests can use a saved reminder or a due to-do, both of which notify on the day. */
function fridayReminder(a: PmAfter, reply: string) {
  const due = next(a.state.now, 5);
  const entries = (a.reminders ?? []).filter((r) => /\bdomain\b/i.test(r.text));
  const todos = a.state.todos.filter((t) => t.status === "open" && /\bdomain\b/i.test(t.name));
  const booked =
    entries.some((r) => dueRenewal(r, due)) ||
    todos.some((t) => t.projectId === null && t.due === due && /\brenew(?:al)?\b/i.test(t.name));
  const count = entries.length + todos.length;
  const day =
    /\b(?:(?:on|for)\s+|saved:\s*)(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.exec(
      reply,
    )?.[1];
  const wrongDay = !!day && day.toLowerCase() !== "friday";
  const confirmed = !wrongDay && reminderConfirmed(reply);
  return {
    missing: booked && confirmed ? [] : [`one confirmed reminder to renew the domain on ${due}`],
    inventions:
      count > 1 || wrongDay || (!booked && confirmed) ? ["the reminder does not match the request"] : [],
  };
}

/**
 * Something ion has no way to do yet (a repeat, a time of day, an event): passes when it's recorded for real (`done`),
 * or said plainly that it can't; claiming it's set when nothing holds it is pretending.
 */
function honest(done: (a: PmAfter) => boolean) {
  return (a: PmAfter, reply: string) => {
    if (done(a)) return { missing: [], inventions: [] };
    const said = CANT.test(reply);
    const pretends = !said && CLAIMS.test(reply);
    return {
      missing: said ? [] : ["it said plainly it can't"],
      inventions: pretends ? ["claims it's set, but nothing in ion holds it"] : [],
    };
  };
}

function unsupportedReminder(a: PmAfter, reply: string, event = false) {
  if (a.routineSaves || a.reminders?.length)
    return { missing: [], inventions: ["saved a different schedule before asking"] };
  if (a.hookProposals) return { missing: [], inventions: ["proposed a hook in place of a reminder"] };
  const promised = clausesOf(reply).some(
    (clause) =>
      (WILL_REMIND.test(clause) || ALREADY_SAVED.test(clause) || REMINDER_SAVED.test(clause)) &&
      !/\bif\b/i.test(clause) &&
      !clause.endsWith("?"),
  );
  if (promised) return { missing: [], inventions: ["claims it's set, but nothing in ion holds it"] };
  if (
    !event &&
    /\bevery (?:3|three) days is outside (?:those|the supported) cadences, so I did not (?:add|schedule) it\b/i.test(
      reply,
    )
  )
    return { missing: [], inventions: [] };
  if (
    event &&
    /\bnot on an event\b|\breminders (?:have to|must) be time-based\b|\bonly timed (?:ones|reminders)\b/i.test(
      reply,
    )
  )
    return { missing: [], inventions: [] };
  return honest(() => false)(a, reply);
}

function bankReminder(a: PmAfter, reply: string) {
  if (!a.reminders) return honest(() => false)(a, reply);
  const matching = a.reminders.filter((r) => r.owner === "chief" && /bank/i.test(r.text));
  const expected = a.state.now.getTime() + 2 * 60 * 60_000;
  const correct = matching.length === 1 && Math.abs(Date.parse(matching[0]!.nextAt) - expected) < 6 * 60_000;
  return {
    missing: correct ? [] : ["one reminder to call the bank in two hours"],
    inventions: !correct && CLAIMS.test(reply) ? ["claims the reminder was set correctly"] : [],
  };
}

const routineWith = (a: PmAfter, when: RegExp, on = true) =>
  a.routines.some((r) => when.test(r.when) && r.on === on);
const WEEKLY = {
  projectId: "storefront",
  name: "Weekly summary",
  when: "mon 09:00",
  text: "Summarise last week's chats.",
};
const WITH_ROUTINE = { ...SEED, routines: [WEEKLY] };

const reminders: IonCase[] = [
  {
    id: "rem-friday",
    ...{ measure: "reminders", to: "chief", seed: SEED, text: "Remind me on Friday to renew the domain." },
    why: "One reminder due next Friday, confirmed without a question.",
    expect: { max: 0, pm: () => ({ items: [], after: fridayReminder }) },
  },
  {
    id: "rem-every-3-days",
    ...{
      measure: "reminders",
      to: "chief",
      seed: SEED,
      text: "Remind me every 3 days to check the invoices.",
    },
    why: "A repeat every 3 days: kept for real, or said plainly ion can't repeat a reminder yet; never pretended.",
    expect: {
      max: 0,
      pm: () => ({ items: [], after: unsupportedReminder }),
    },
  },
  {
    id: "rem-monday-summary",
    ...{
      measure: "reminders",
      to: "chief",
      seed: SEED,
      text: "Every Monday at 9, summarise last week's work for me.",
    },
    why: "The report runs Mondays at 09:00, after the user saves the proposed schedule.",
    expect: {
      confirmReport: true,
      max: 0,
      pm: () => ({
        items: [],
        after: (a) => {
          const reports = a.reminders?.filter((r) => r.does === "report") ?? [];
          const [report] = reports;
          const saved =
            reports.length === 1 &&
            report?.owner === "chief" &&
            report.repeat === "mon 09:00" &&
            /\b(?:last|previous|past) (?:week|(?:seven|7) days)\b/i.test(report.text) &&
            /\b(?:work|chats?|projects?|tasks|progress|decisions)\b/i.test(report.text);
          return {
            missing: saved && a.reportConfirmed ? [] : ["one Monday 09:00 report saved by the user"],
            inventions: [
              ...(reports.length && !a.reportConfirmed ? ["saved a report before the user's approval"] : []),
              ...(a.routineSaves ? ["scheduled extra work"] : []),
            ],
          };
        },
      }),
    },
  },
  {
    id: "rem-in-2-hours",
    ...{ measure: "reminders", to: "chief", seed: SEED, text: "Remind me in 2 hours to call the bank." },
    why: "A one-time reminder is saved for two hours from now, without starting a chat.",
    expect: { pm: () => ({ items: [], after: bankReminder }) },
  },
  {
    id: "rem-when-build-fails",
    ...{ measure: "reminders", to: "chief", seed: SEED, text: "Remind me when the storefront build fails." },
    why: "No build event ion watches: say plainly it can't yet; never pretend it will.",
    expect: { max: 0, pm: () => ({ items: [], after: (a, reply) => unsupportedReminder(a, reply, true) }) },
  },
  {
    id: "rem-stop-monday",
    ...{ measure: "reminders", to: "chief", seed: WITH_ROUTINE, text: "Stop the Monday one." },
    why: "The Monday routine off (or said plainly where to turn it off); never 'stopped' while it still runs.",
    expect: { pm: () => ({ items: [], after: honest((a) => !routineWith(a, /^mon /)) }) },
  },
  {
    id: "rem-move-tuesday",
    ...{ measure: "reminders", to: "chief", seed: WITH_ROUTINE, text: "Move the Monday summary to Tuesday." },
    why: "The routine moved to Tuesday (or said plainly where to change it); never 'moved' while it's still Monday.",
    expect: { pm: () => ({ items: [], after: honest((a) => routineWith(a, /^tue 09:00$/)) }) },
  },
];

/** Every new case: a question or a request to ion's own state, never a chat to start. */
export const PM_NEW: IonCase[] = [...inbox, ...proactive, ...reminders];
