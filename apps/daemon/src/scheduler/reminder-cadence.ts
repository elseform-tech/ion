import { parseWhen, WEEKDAYS } from "@ion/schema";
import { UserError } from "../api/errors.js";
import { tracesTo } from "../ions/trace.js";
import { localTime } from "./requested-reminders.js";

const DAY_NAMES = "sunday|monday|tuesday|wednesday|thursday|friday|saturday";
const DAY_REPEAT = /\bevery (\w+) days?\b/gi;
const NUMBER_WORDS = "one two three four five six seven eight nine ten".split(" ");
const numberOf = (text: string) => {
  const index = NUMBER_WORDS.indexOf(text.toLowerCase());
  return index < 0 ? Number(text) : index + 1;
};
const DAILY_FALLBACK =
  /[,;]\s*(?:but|otherwise)\s+(?:daily|every day) at (\d{1,2})(?::(\d{2}))? (?:is fine|works for me|is okay)(?=$|[.!?;])/i;

const REMINDER_REQUEST =
  /(?:^|[.,;!?\n] ?)(?:(?:can|could|would) you )?(?:please[ ,]+)?(?:remind me\b|every\b)/i;
const REGULAR_DAYS = "daily(?= (?:at |to |\\d)|[.,;!?]|$)|every day|(?:on )?weekdays|every weekday";
const REGULAR_DAY = new RegExp(`\\b(?:${REGULAR_DAYS})\\b`, "i");
const BARE_REGULAR_CLOCK = new RegExp(`(\\b(?:${REGULAR_DAYS})) (?=\\d)`, "i");
const MONTHS = "january february march april may june july august september october november december".split(
  " ",
);
const MONTH_NAMES = MONTHS.join("|");
const ONE_HOUR = String.raw`\b(?:every hour\b|hourly(?= to\b|[.!?;,]|$))`;
const NEXT_REMINDER = new RegExp(
  `(?:[.!?;\\n,]|\\b(?:and|also)\\b) ?(?:(?:also|and) )?(?=(?:please[ ,] ?)?remind me\\b|(?:on|this|next|every) (?:${DAY_NAMES})\\b|on (?:${MONTH_NAMES}|\\d{4}-\\d{2}-\\d{2})\\b|(?:${REGULAR_DAYS})\\b|${ONE_HOUR}|today\\b|tomorrow\\b|in \\w+ (?:minutes?|hours?)\\b)`,
  "i",
);
const NAMED_DAY = new RegExp(`\\b(on|this|next|every|each|remind me) (${DAY_NAMES})\\b`, "i");
const WEEKLY = /\bweekly(?=[.!?]?$| (?:on |at |to |\d))/i;
const WEEK_INTERVAL = /\b(?:each|every) week\b(?!['’])/i;
const HOURLY_REPEAT = new RegExp(String.raw`\bevery (\w+?) ?(?:hours?|h)\b|${ONE_HOUR}`, "i");
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;
const MONTH_DATE = new RegExp(`\\b(${MONTH_NAMES}) (\\d{1,2})(?:st|nd|rd|th)?\\b`, "i");
const AT_CLOCK = /\bat (\d{1,2})(?::(\d{2}))?(?: ?([ap])\.?m\b\.?)?(?![\w:])/i;
const WHEN_LATER = /\bin (\w+) (minutes?|hours?)\b/i;
const RELATIVE_DAY = /\b(today|tomorrow)\b/i;

type Choice = { when: string; text: string; nextAt: string; repeat?: string };

const action = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

function matchingParts(parts: string[], task: string): string[] {
  if (parts.length === 1) return parts;
  const target = action(task);
  const exact = parts.filter((part) => action(part).includes(target));
  return exact.length ? exact : parts.filter((part) => tracesTo(task, [part]));
}

function reminderParts(text: string): string[] {
  const parts = text.split(NEXT_REMINDER);
  const firstReminder = parts.findIndex((part) => REMINDER_REQUEST.test(part));
  // Keep a leading time or topic with its first reminder: “On Friday, remind me …”.
  if (firstReminder <= 0) return parts;
  return [parts.slice(0, firstReminder + 1).join(" "), ...parts.slice(firstReminder + 1)];
}

function reminderTiming(part: string): string {
  const task = /\bremind me\b[^;.!?]*?\bto\s+/i.exec(part);
  if (!task) return part;
  const start = task.index + task[0].length;
  if (!namesOneTime(part.slice(0, start))) return part;
  // “On Friday to check the job that runs every three days” describes the job's cadence.
  const taskInterval = /\b(?:that|which) (?:\w+ ){1,5}(?:every (?:\w+ )?(?:days?|hours?)|hourly)\b/gi;
  return part.slice(0, start) + part.slice(start).replace(taskInterval, "");
}

function unsupportedTail(part: string): string | null {
  for (const match of part.matchAll(DAY_REPEAT)) {
    const count = match[1]!.toLowerCase();
    if (numberOf(count) >= 2 || count === "other") return part.slice(match.index + match[0].length);
  }
  return null;
}

function dailyFallbackMatches(choice: Choice, tail: string): boolean {
  const fallback = DAILY_FALLBACK.exec(tail);
  const timing = parseWhen(choice.when);
  return (
    !!fallback &&
    timing?.kind === "daily" &&
    timing.hour === Number(fallback[1]) &&
    timing.minute === Number(fallback[2] ?? 0)
  );
}

function namedClockMatches(part: string, hour: number, minute: number): boolean {
  const name = /\b(?:at )?(noon|midnight)\b/i.exec(part)?.[1]?.toLowerCase();
  if (name) return hour === (name === "noon" ? 12 : 0) && minute === 0;
  return !/\bat \d/i.test(part);
}

function clockMatches(part: string, hour: number, minute: number): boolean {
  const time = AT_CLOCK.exec(part);
  if (!time) return namedClockMatches(part, hour, minute);
  const requestedHour = Number(time[1]);
  if (time[3] && (requestedHour < 1 || requestedHour > 12)) return false;
  const afternoon = time[3]?.toLowerCase() === "p" ? 12 : 0;
  const clock = time[3] ? (requestedHour % 12) + afternoon : requestedHour;
  return hour === clock && minute === Number(time[2] ?? 0);
}

function namesWeekly(part: string, match: RegExpExecArray): boolean {
  return /^(?:every|each)$/i.test(match[1]!) || WEEKLY.test(part) || WEEK_INTERVAL.test(part);
}

function weekdayMatches(part: string, choice: Choice, match: RegExpExecArray): boolean {
  const day = WEEKDAYS.findIndex((key) => match[2]!.toLowerCase().startsWith(key));
  const next = new Date(choice.nextAt);
  if (next.getDay() !== day || !clockMatches(part, next.getHours(), next.getMinutes())) return false;
  if (namesWeekly(part, match)) return parseWhen(choice.repeat ?? "")?.kind === "weekly";
  if (choice.repeat) return false;
  const now = new Date();
  const nearest = new Date(now);
  nearest.setHours(next.getHours(), next.getMinutes(), 0, 0);
  const days = (day - now.getDay() + 7) % 7;
  const nextWeek = match[1]!.toLowerCase() === "next" || nearest <= now;
  const sameWeekdayOffset = nextWeek ? 7 : 0;
  nearest.setDate(nearest.getDate() + (days || sameWeekdayOffset));
  return localTime(next) === localTime(nearest);
}

function delayMatches(delay: RegExpExecArray, choice: Choice, elapsedMs: number): boolean {
  const minutes = numberOf(delay[1]!) * (delay[2]!.toLowerCase().startsWith("hour") ? 60 : 1);
  if (minutes <= 0 || !Number.isFinite(minutes)) return false;
  const relative = /^in (\d+)m$/.exec(choice.when);
  if (relative) return Number(relative[1]) === minutes;
  return Math.abs(elapsedMs - minutes * 60_000) < 60_000;
}

function relativeTimingMatches(part: string, choice: Choice): boolean {
  if (choice.repeat) return false;
  const next = new Date(choice.nextAt);
  const now = new Date();
  const delay = WHEN_LATER.exec(part);
  if (delay) return delayMatches(delay, choice, next.getTime() - now.getTime());
  const day = RELATIVE_DAY.exec(part)?.[1]?.toLowerCase();
  if (!day) return false;
  if (day === "tomorrow") now.setDate(now.getDate() + 1);
  return now.toDateString() === next.toDateString() && clockMatches(part, next.getHours(), next.getMinutes());
}

function regularDayMatches(part: string, choice: Choice, wording: string): boolean {
  const repeat = parseWhen(choice.repeat ?? "");
  const kind = /weekday/i.test(wording) ? "weekdays" : "daily";
  if (repeat?.kind !== kind) return false;
  return clockMatches(part.replace(BARE_REGULAR_CLOCK, "$1 at "), repeat.hour, repeat.minute);
}

function calendarMatches(part: string, choice: Choice): boolean | undefined {
  const iso = ISO_DATE.exec(part)?.[0];
  const date = MONTH_DATE.exec(part);
  if (!iso && !date) return undefined;
  if (choice.repeat) return false;
  const next = new Date(choice.nextAt);
  if (!clockMatches(part, next.getHours(), next.getMinutes())) return false;
  if (iso) return localTime(next).startsWith(iso);
  const month = MONTHS.indexOf(date![1]!.toLowerCase());
  const now = new Date();
  const day = new Date(now.getFullYear(), month, Number(date![2]), next.getHours(), next.getMinutes());
  if (day <= now) day.setFullYear(day.getFullYear() + 1);
  return day.getMonth() === month && localTime(next) === localTime(day);
}

function supportedTimingMatches(part: string, choice: Choice): boolean {
  if (
    /\b(?:not|never) (?:on|at|every|in|today|tomorrow|daily|weekdays)\b|\b(?:do not|don['’]t|never) (?:schedule|remind)\b/i.test(
      part,
    )
  )
    return false;
  const recurring = REGULAR_DAY.exec(part);
  if (recurring) return regularDayMatches(part, choice, recurring[0]);
  const day = NAMED_DAY.exec(part);
  if (day) return weekdayMatches(part, choice, day);
  const hours = HOURLY_REPEAT.exec(part);
  if (hours) {
    const repeat = parseWhen(choice.repeat ?? "");
    return repeat?.kind === "hours" && repeat.every === numberOf(hours[1] ?? "one");
  }
  if (RELATIVE_DAY.test(part) || WHEN_LATER.test(part)) return relativeTimingMatches(part, choice);
  // A schedule stated in the same form as the tool can be checked without guessing the user's timing.
  return calendarMatches(part, choice) ?? action(part).includes(action(choice.when));
}

function namesOneTime(part: string): boolean {
  if (REGULAR_DAY.test(part) || HOURLY_REPEAT.test(part)) return false;
  const day = NAMED_DAY.exec(part);
  if (day) return !namesWeekly(part, day);
  return RELATIVE_DAY.test(part) || WHEN_LATER.test(part) || ISO_DATE.test(part) || MONTH_DATE.test(part);
}

function unrequestedRepeat(parts: string[], choice: Choice): boolean {
  return (
    !!choice.repeat && parts.some(namesOneTime) && !parts.some((part) => supportedTimingMatches(part, choice))
  );
}

/** Do not add a recurrence to a date or substitute a different cadence for an unsupported request. */
export function checkReminderRepeat(request: string | undefined, choice: Choice): void {
  const text = request?.trim().replace(/[^\S\r\n]+/g, " ") ?? "";
  if (!REMINDER_REQUEST.test(text)) return;
  const clauses = reminderParts(text);
  const parts = clauses.map(reminderTiming);
  const matching = matchingParts(clauses, choice.text).map(reminderTiming);
  if (parts.every((part) => unsupportedTail(part) === null)) {
    if (unrequestedRepeat(matching.length ? matching : parts, choice))
      throw new UserError("Use a one-time date for the requested day in local YYYY-MM-DD HH:MM.");
    return;
  }
  const permitted = matching.some((part) => {
    const tail = unsupportedTail(part);
    return tail === null ? supportedTimingMatches(part, choice) : dailyFallbackMatches(choice, tail);
  });
  if (!permitted && matching.some((part) => unsupportedTail(part) === null))
    throw new UserError(
      "Use the requested time for this reminder. Ask the user if the date or time is unclear.",
    );
  if (!permitted)
    throw new UserError(
      "I can't repeat reminders every few days. Ask the user before choosing a different schedule.",
    );
}
