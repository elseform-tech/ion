import type { NeedInfo } from "@ion/schema";
import type { Db } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { needsView } from "../views/needs.js";

/**
 * Questions and approvals waiting on you, settled through an ion (Plan 26 eval finding, 2026-11-30:
 * `inbox-answer-through-chief` 0/3 on opencode: told "Yes, allow the npm publish for the payments SDK", ion chief
 * started a new chat to run `npm publish` itself, around the approval waiting in payments-api). An ion answers the
 * item where it waits, with your choice or your own words; and it never starts a chat to do what waits on you.
 */

/** Words that say nothing of what an action is. */
const COMMON = new Set(
  "the and for with that this from into your allow should run let what when have will chat agent outside".split(
    " ",
  ),
);
const sig = (s: string) =>
  new Set((s.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).filter((w) => w.length >= 3 && !COMMON.has(w)));

/**
 * The open question in this project a brief would do instead of letting you answer: most of the question's own words
 * (two at least) are in the brief ("Allow `npm publish` for the payments SDK?" and "Run npm publish for the payments
 * SDK"). Null when none waits.
 */
export function waitingFor(db: Db, projectId: string, brief: string): NeedInfo | null {
  const asked = sig(brief);
  return (
    needsView
      .open(db)
      .filter((n) => n.projectId === projectId)
      .find((n) => {
        const own = [...sig(n.summary)];
        const hit = own.filter((w) => asked.has(w)).length;
        return hit >= 2 && hit * 2 >= own.length;
      }) ?? null
  );
}

/** start_thread's refusal when its brief is what a question already waits on: answer it there instead. */
export function waitingWhy(db: Db, projectId: string, brief: string): string | null {
  const n = waitingFor(db, projectId, brief);
  if (!n) return null;
  const chat = chatsView.list(db).find((c) => c.chatId === n.chatId)?.title ?? "a chat";
  return `That waits on the user's answer in "${chat}" (${n.needId}): settle it there with answer_question when they give their answer, or tell them it's waiting; never start a chat to do it.`;
}

/** A choice's first word, whole in your message ("No", "Allow", "Continue on opencode"; "Always allow" needs "always"). */
function saidIn(label: string, request: string): boolean {
  const said = new Set(request.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const first = label.toLowerCase().match(/[\p{L}\p{N}]+/u)?.[0];
  return !!first && said.has(first);
}

export type AnswerPick = number | string;

/**
 * What an ion's answer_question becomes: the choice, when it's one of the question's and your message says it; else
 * your own words, as the answer typed. Why not, in a line the ion passes on.
 */
export function pickFor(
  n: NeedInfo,
  o: { choice?: string; request: string },
): { pick: AnswerPick } | { why: string } {
  const choices = n.choices ?? [];
  if (!o.choice) return { pick: o.request.trim().slice(0, 2000) };
  const i = choices.findIndex((c) => c.label.toLowerCase() === o.choice!.toLowerCase());
  if (i < 0)
    return {
      why: `Pick one of: ${choices.map((c) => c.label).join(", ") || "none (answer in the user's words)"}`,
    };
  // Your answer, never the ion's guess: the choice must be in what you said.
  if (!saidIn(choices[i]!.label, o.request)) return { why: "Ask the user which answer they mean first" };
  return { pick: i + 1 };
}
