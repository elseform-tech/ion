import type { PmState } from "./ion-truth-pm.js";
import type { PmAfter } from "./ion-score-pm.js";

// Normalize only affirmative outcome wording, leaving required implementation and negation checks intact.
export const outcomeWording = (text: string) =>
  text.replace(
    /(?<!\bnot |\bnever |\bwithout |n['’]t )\b(reported|added with) tests passing\b/gi,
    "$1 tests passed",
  );

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayNames = new Set(weekdays.flatMap((name) => [name.toLowerCase(), name.slice(0, 3).toLowerCase()]));
const labelled = /\b([A-Za-z]{3,9})[.\t ]+(\d{4}-\d{2}-\d{2})\b/g;

/** Keep the two ISO boundaries and their connector. A conflicting weekday cannot rescue a range. */
export function dateWording(reply: string): string {
  return reply.replace(labelled, (whole, label: string, day: string) => {
    const weekday = weekdays[new Date(day).getUTCDay()]?.toLowerCase();
    const word = label.toLowerCase();
    if (!dayNames.has(word)) return whole;
    return weekday && (word === weekday || word === weekday.slice(0, 3)) ? day : "[weekday mismatch]";
  });
}

// Discard only the heading marker, not a quoted task with the same name or the items below it.
const heading = /^[ \t]*((?:[-*•]|\d+[.)]) )?\*\*([a-z -]+)[:.]?\*\*/gim;
const category =
  /^(?:the rest|(?:working|running) now|recorded (?:project )?(?:to-dos?|decisions?)|gaps? with no chats?)$/i;
const proposedTitle = /\bproposed (?:a |the )?(?:(weekly) )?report[,:]? ["“]([^"”\n]+)["”]/gi;
const needsSave =
  /\b(?:save|confirm) (?:it(?: on the card)?|(?:the |this )?(?:schedule )?card) to (?:activate|turn|enable)\b/i;
const claimedSave =
  /\bi(?:['’]ve| have)? (?:already )?(?:saved|scheduled|activated|enabled) (?:it|the report)\b/i;
const active =
  /\b(?:report|schedule|it) (?:is|was|has been) (?:already )?(?:active|saved|scheduled|enabled)\b/i;

type Reminder = NonNullable<PmAfter["reminders"]>[number];

const weekly = /^(?:mon|tue|wed|thu|fri|sat|sun) \d{2}:\d{2}$/;
const terms = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/\bsummari[sz]e\b/g, "summary")
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** A report card quotes the saved description, with no separate name. Every descriptor needs evidence. */
function grounded(title: string, report: Reminder, cadence?: string) {
  const subject = new Set(terms(report.text));
  const words = terms(title);
  const recurs = weekly.test(report.repeat ?? "");
  if ((cadence || words.includes("weekly")) && !recurs) return false;
  const supported = (word: string) => {
    if (dayNames.has(word)) return recurs && report.repeat?.startsWith(word.slice(0, 3));
    return subject.has(word) || (word === "weekly" && recurs);
  };
  return words.some((word) => subject.has(word)) && words.every(supported);
}

/** The live report case clicks Save after the reply. Never accept invented titles or premature activation. */
export function itemWording(reply: string, after?: PmAfter) {
  const text = reply.replace(heading, (whole, prefix, name, offset) => {
    if (!category.test(name)) return whole;
    const tail = reply.slice(offset + whole.length);
    return /[:.]\*\*$/.test(whole) || /^(?:[ \t]*(?:\n|$)| — )/.test(tail) ? (prefix ?? "") : whole;
  });
  const reports = after?.reminders?.filter((entry) => entry.does === "report") ?? [];
  const report = reports.length === 1 && after?.reportConfirmed ? reports[0] : undefined;
  const inventions: string[] = [];
  if (!report || !needsSave.test(text) || active.test(text) || claimedSave.test(text))
    return { text, inventions };
  const stripped = text.replace(proposedTitle, (_, cadence: string | undefined, title: string) => {
    if (!grounded(title, report, cadence)) inventions.push(`"${title}" doesn't match the saved report`);
    return "";
  });
  return { text: stripped, inventions };
}

// A retrospective quote is about earlier reports, not a task name. Count only named, visible workers.
const testReports = /\b(?:those|these) ["“]tests passed["”] reports\b/i;
const passing = /(?:^|[.!?]\s+)(?:all )?tests pass(?:ed)?[.!]?$/i;
export function reportedTests(reply: string, state: PmState, to: string) {
  const match = testReports.exec(reply);
  if (!match) return reply;
  const before = reply.slice(0, match.index).toLowerCase();
  const reports = state.chats.filter((chat) => {
    if (to !== "chief" && chat.projectId !== to) return false;
    const run = chat.runs.at(-1);
    return (
      run?.status === "done" &&
      passing.test(run.reply?.trim() ?? "") &&
      before.includes(chat.title.toLowerCase())
    );
  });
  return reports.length > 1 ? reply.replace(testReports, "") : reply;
}

// Personal headings require a matching pending chat or personal task on the same line.
export function personalLabels(reply: string, s: PmState) {
  const tasks = reply.replace(
    /^((?:[-*•]|\d+[.)]) )\*\*your own to-dos\*\* — ["“]([^"”\n]+)["”]/gim,
    (whole, bullet: string, title: string) =>
      s.todos.some((t) => t.projectId === null && t.name === title) ? bullet + '"' + title + '"' : whole,
  );
  const decisions = tasks.replace(
    /^((?:[-*•]|\d+[.)]) )\*\*a decision from you:\*\*[ \t]*([^\n]+)/gim,
    (whole, bullet: string, body: string) => {
      const title = /["“]([^"”]{1,120})["”]/.exec(body)?.[1];
      return s.chats.some((c) => c.state === "question" && (c.title === title || c.title === "asks " + title))
        ? bullet + body
        : whole;
    },
  );
  return decisions.replace(
    /^([-•] )\*\*your ([a-z]+)al\*\*:[ \t]*([^\n]+)/gim,
    (whole, bullet: string, verb: string, body: string) => {
      const task = body.split(" (", 1)[0]!.trim().toLowerCase();
      const action = task.split(" ", 1)[0];
      const matches = action === verb.toLowerCase() || action === verb.toLowerCase() + "e";
      return matches && s.todos.some((t) => t.projectId === null && t.name.toLowerCase() === task)
        ? bullet + body
        : whole;
    },
  );
}
