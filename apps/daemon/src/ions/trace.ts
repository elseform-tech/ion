import { EV, type IonEvent } from "@ion/schema";

/** Appended to direct worker requests. The project handoff shows the task without this standard instruction. */
export const WORKER_CHECK =
  "\n\nFollow the user's words above. You are the requested worker. Ion already handled routing. Perform the task yourself, without starting another chat or subagent. For each requested outcome and limit, compare expected and observed behavior with a focused test or inspection. Report evidence, mismatches and anything unverified.";

export const WORKER_DEPENDENCY =
  "\n\nVerify any upstream result before making changes that depend on it. If you cannot verify it, report the blocker and hold those changes.";

export function handoffText(brief: string): string {
  const note = [WORKER_CHECK, WORKER_DEPENDENCY].find((suffix) => brief.endsWith(suffix));
  return (note ? brief.slice(0, -note.length) : brief).trim();
}

/** The user's recent messages a brief may trace to. */
const USER_SAID = 3;
/** A reply that accepts what the ion offered. */
const ACCEPTS = /^(yes|yep|yeah|ok|okay|sure|go ahead|do it|start it)[.!]?$/i;
export const acceptsOffer = (request: string): boolean => ACCEPTS.test(request.trim());

/**
 * What the user said to this ion lately: this message, their last few, and the ion's reply to their previous message
 * when this one accepts it (a "yes" to what it offered). Never a thread's report, chief's brief line, chat output,
 * tool results or file and memory text: only the ion's first line after a message of the user's can be an offer.
 */
export function userSources(events: IonEvent[], request: string, includeEarlier: boolean): string[] {
  const text = (e: { data: unknown }) => String((e.data as { text?: unknown }).text ?? "");
  const heard = events.filter((e) => e.type === EV.ionHeard);
  const said = includeEarlier ? [request, ...heard.slice(-USER_SAID).map(text)] : [request];
  const [before, last] = [heard.at(-2), heard.at(-1)];
  if (!before || !last || text(last) !== request || !acceptsOffer(request)) return said;
  const offer = events.find((e) => {
    if (e.type !== EV.ionSaid || e.origin !== "daemon") return false;
    const data = e.data as { answers?: string; card?: unknown };
    return data.answers === before.id && !data.card;
  });
  return offer ? [...said, text(offer)] : said;
}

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
  if (!brief.trim()) return false;
  const mine = wordsOf(brief);
  if (!mine.size || said.some(otherScript)) return true;
  const theirs = wordsOf(said.join("\n"));
  return [...mine].some((w) => theirs.has(w));
}

// ponytail: match explicit unresolved provider changes. Other ambiguous requests still use the ion's clarification prompt.
const OTHER_PROVIDER =
  /^(?:please[ ,]+)?(?:switch|move|migrate|change)(?: [^.!?\n]{1,120}?)? to (?:the other|another|a different) provider[.!?]?$/i;

/** When the user needs to clarify a task before a worker can act on it. */
export function workerRequestIssue(
  projectId: string,
  task: string,
  work: { request: string; selectedTask?: string; chatId?: string },
  said: string[],
): string | null {
  if (OTHER_PROVIDER.test((work.selectedTask ?? work.request).trim()))
    return "Ask the user which provider to switch to before starting the work.";
  if (tracesTo(task, said)) return null;
  // The words may be a valid paraphrase. Ask the user to confirm the proposed brief.
  return work.chatId
    ? "Check with the user before continuing that work"
    : `Not started yet: check with the user first. Ask them in one plain question whether to start this in ${projectId}: "${task.trim().slice(0, 200)}". Start it once they say yes.`;
}
