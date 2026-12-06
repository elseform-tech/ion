import type { IonCard, NeedInfo } from "@ion/schema";
import type { Db } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { needsView } from "../views/needs.js";

/**
 * Questions and approvals waiting on you, settled through an ion (Plan 26 eval finding, 2026-11-30:
 * `inbox-answer-through-chief` 0/3 on opencode: told "Yes, allow the npm publish for the payments SDK", ion chief
 * started a new chat to run `npm publish` itself, around the approval waiting in payments-api). An ion shows you the
 * item's own card, which your click answers where it waits; and it never starts a chat to do what waits on you.
 */

/** A plain thank-you needs no model turn. Messages with anything else go through as usual. */
export const thankYouReply = (text: string): string | undefined =>
  /^(?:thanks|thank you)(?:[,!.]? that['’]s all for (?:now|today))?[.!]?$/i.test(text.trim())
    ? "Anytime."
    : undefined;

/** Words that say nothing of what an action is. */
const COMMON = new Set(
  "the and for with that this from into your allow should run let what when have will chat agent outside".split(
    " ",
  ),
);
const sig = (s: string) =>
  new Set((s.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).filter((w) => w.length >= 3 && !COMMON.has(w)));

/** Questions whose action words match the request. */
export function matchingQuestions(open: NeedInfo[], request: string): NeedInfo[] {
  const asked = sig(request);
  return open.filter((n) => {
    const own = [...sig(n.summary)];
    const hit = own.filter((w) => asked.has(w)).length;
    return hit >= 2 && hit * 2 >= own.length;
  });
}

/** The open question in this project a brief would do instead of letting you answer. */
export function waitingFor(db: Db, projectId: string, brief: string): NeedInfo | null {
  return (
    matchingQuestions(
      needsView.open(db).filter((n) => n.projectId === projectId),
      brief,
    )[0] ?? null
  );
}

/** start_thread's refusal when its brief is what a question already waits on: answer it there instead. */
export function waitingWhy(db: Db, projectId: string, brief: string): string | null {
  const n = waitingFor(db, projectId, brief);
  if (!n) return null;
  const chat = chatsView.list(db).find((c) => c.chatId === n.chatId)?.title ?? "a chat";
  return `That waits on the user's answer in "${chat}" (${n.needId}): show it to the user with show_question; never start a chat to do it.`;
}

/**
 * The card for a question waiting on you (its own question and choices, its id), for an ion's thread: your click
 * answers it where it waits. The ion never answers it (commit review, 2026-11-30: "don't allow that" would have).
 */
export function questionCard(n: NeedInfo): Extract<IonCard, { kind: "question" }> {
  return {
    kind: "question",
    ...{ needId: n.needId, chatId: n.chatId, projectId: n.projectId ?? "" },
    question: n.summary.slice(0, 1000) || "A question",
    // The question box redesign (the user, 2026-11-30): the same options as the chat's box, each with its one line.
    choices: (n.choices ?? []).slice(0, 4).map((c) => ({
      label: c.label,
      ...(c.consequence ? { consequence: c.consequence } : {}),
      ...(c.recommended ? { recommended: true } : {}),
    })),
    ...(n.blocked || n.sandbox ? {} : { typed: true }),
  };
}

/** show_question's work: the question's own card in the ion's thread, when it still waits. */
export const showQuestionOf =
  (c: {
    db: Db;
    ions: { confirms: { show(ionId: string, card: Extract<IonCard, { kind: "question" }>): void } };
  }) =>
  (ionId: string, needId: string): void => {
    const n = needsView.open(c.db).find((x) => x.needId === needId);
    if (n) c.ions.confirms.show(ionId, questionCard(n));
  };
