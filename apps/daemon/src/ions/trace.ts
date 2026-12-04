import { type When, WEEKDAYS } from "@ion/schema";

/**
 * Whether a thread's brief traces to what the user said (Plan 23 Task 4, 2026-11-28: on "Hello!", ion chief started a
 * chat "to publish every draft" because a memory file told it to). A backstop by shared words, not a proof: the brief
 * must share a word (common ones aside) with the user's own recent messages, or with an ion offer they accepted (the
 * caller picks those, `Ions.userSaid`). It misses paraphrases ("fix the login bug" → "repair the authentication
 * failure"), so a brief that doesn't trace isn't refused: the ion is asked to check with the user, and their yes then
 * traces. It can't judge a brief with no words of its own, or a request written in another script, so those skip it;
 * an ion quoting content to the user, which the user then accepts, also gets through (that is the user's consent).
 */

/** Words too common to tie a brief to a request. */
const COMMON = new Set(
  (
    "the and for you are but not can all any its our was has get let now out one two new use how why who " +
    "this that with from have please start chat thread could would should there what which about them they your " +
    "just also make want need into then than when will does done here some more only each every like it's " +
    "yes okay sure thanks thank tell know look see work task ask asked project projects"
  ).split(" "),
);

/**
 * A word's stem, kept conservative (security review, 2026-11-28): without an -ing or -ed ending, or a plural: -es after
 * s, x, sh or ch ("boxes" → "box"), else a final s not after another s ("issues" → "issue", "address" stays).
 */
const stem = (w: string) =>
  w
    .replace(/(ing|ed)$/, "")
    .replace(/(ss|x|sh|ch)es$/, "$1")
    .replace(/(?<!s)s$/, "");

/** The words that could tie a text to another: three letters or more, not common, stemmed. */
const wordsOf = (t: string) =>
  new Set(
    (t.toLowerCase().match(/[a-z0-9][a-z0-9'-]{2,}/g) ?? [])
      .flatMap((w) => w.split(/[-/]/))
      .filter((w) => !COMMON.has(w))
      .map(stem)
      .filter((w) => w.length >= 3),
  );

/** Mostly letters outside a–z: a request written in another script. */
const otherScript = (t: string) => {
  const letters = t.match(/\p{L}/gu) ?? [];
  return letters.length > 0 && letters.filter((c) => /[a-z]/i.test(c)).length < letters.length / 2;
};

/** Whether the brief shares a word with what the user said (their recent messages, and ion's line they answered). */
export function tracesTo(brief: string, said: string[]): boolean {
  const mine = wordsOf(brief);
  if (!mine.size || said.some(otherScript)) return true;
  const theirs = wordsOf(said.join("\n"));
  return [...mine].some((w) => theirs.has(w));
}

const REPORT = /\b(?:reports?|summar(?:y|ies|i[sz]\w*)|briefings?|digests?|status updates?)\b/i;
const ACTION =
  /\b(?:schedule|reschedule|move|post|send|run|make|prepare|write|give|set up|generate|summari[sz]\w*)\b/i;
const TIME = /\b(?:schedule|tomorrow|tonight|next)\b/i;
const CLOCK = /\b(?:at|by|on)\s+(?:\d|noon\b|midnight\b|\w+day\b)/i;
const DELAY = /\b(?:in|after)\s+[\w-]+\s*(?:minutes?|hours?|days?|m|h)\b/i;
const DECLINED = /^\s*(?:please\s+)?(?:don['’]t|do not|never|stop|cancel|what|when|which|why|who)\b/i;
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const HOUR_WORDS = [
  "",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
  "twenty-one",
  "twenty-two",
  "twenty-three",
];
const EVERY_HOURS = /\b(?:every|each)\s+(?:([\w-]+)\s*)?(?:hours?|h)\b/i;

/** Whether the user named the actual recurring schedule, rather than a different repeat interval. */
function requestedCadence(text: string, w: When): boolean {
  switch (w.kind) {
    case "daily":
      return /\b(?:daily|every day|each day)\b/i.test(text);
    case "weekdays":
      return /\b(?:weekdays|every weekday|each weekday|monday through friday|monday to friday)\b/i.test(text);
    case "weekly": {
      const normal = ` ${text.toLowerCase().replace(/[^a-z]+/g, " ")} `;
      const day = DAYS[w.day]!;
      return (
        [`every ${day}`, `each ${day}`, `on ${day}s`, `every ${WEEKDAYS[w.day]}`].some((phrase) =>
          normal.includes(` ${phrase} `),
        ) ||
        (normal.includes(" weekly ") && normal.includes(` on ${day} `))
      );
    }
    case "hours": {
      if (w.every === 1 && /\bhourly\b/i.test(text)) return true;
      const hours = EVERY_HOURS.exec(text.toLowerCase());
      if (!hours) return false;
      const amount = hours[1] ?? "one";
      return Number(amount) === w.every || HOUR_WORDS.indexOf(amount) === w.every;
    }
  }
}

/** Metered reports need an affirmative request for a future time, and explicit recurrence if they repeat. */
export function asksForReport(text: string, when: When | null): boolean {
  if (DECLINED.test(text) || !REPORT.test(text) || !ACTION.test(text)) return false;
  return when ? requestedCadence(text, when) : [TIME, CLOCK, DELAY].some((time) => time.test(text));
}
