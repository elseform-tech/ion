import { ApiCallError, type IonClient } from "@ion/client/browser";
import { stripControl } from "@ion/schema";
import { useState } from "react";
import { type QPick, QuestionBox } from "./QuestionBox.js";
import type { Item } from "./timeline.js";

type Question = Extract<Item, { kind: "question" }>;

/** Answers the question, showing ion's refusal (already answered, the run stopped…) in place. */
function useAnswer(client: IonClient, needId: string) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const answer = async (pick: QPick, always: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await client.call("need.answer", { needId, ...pick, scope: always ? "project" : "chat" });
    } catch (e) {
      setError(e instanceof ApiCallError ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, answer };
}

/** Everything an agent wrote, without control or invisible direction characters (they could disguise a command). */
function clean(q: Question): Question {
  return {
    ...q,
    question: stripControl(q.question),
    ...(q.why ? { why: stripControl(q.why) } : {}),
    ...(q.note ? { note: stripControl(q.note) } : {}),
    choices: q.choices.map((c) => ({
      ...c,
      label: stripControl(c.label),
      consequence: stripControl(c.consequence),
    })),
  };
}

/** ion's own question (its sandbox, a call it stopped, a limit): its options say how far they reach. */
const ionsOwn = (q: Question) => Boolean(q.blocked || q.sandbox || q.noRemember);

/**
 * The targets only your click may allow, in the warning colour (commit security review, 2026-11-29); stripped as the
 * question is, so they match its pills.
 */
const riskyOf = (q: Question) =>
  q.wants ? new Set(q.wants.items.filter((i) => i.risky).map((i) => stripControl(i.target))) : undefined;

/**
 * An open question, above the message box (the question box redesign, the user, 2026-11-30): the question with its
 * highlights, numbered options with their one line, your own words where it takes them. An agent's question has
 * Always (for this project) by it; ion's own say it in their options. A call ion stopped, or its sandbox, shows what
 * would run and takes no words of yours.
 */
export function QuestionBar({
  client,
  question: raw,
  keys = "window",
}: {
  client: IonClient;
  question: Question;
  keys?: "window" | "focus";
}) {
  const question = clean(raw);
  const [always, setAlways] = useState(false);
  const { error, busy, answer } = useAnswer(client, question.needId);
  if (question.resolved) return null;
  const own = ionsOwn(question);
  const risky = riskyOf(question);
  const keep = own ? undefined : { label: "Always for this project", on: always, set: setAlways };
  return (
    <QuestionBox
      question={question.question}
      options={question.choices}
      typed={!question.blocked && !question.sandbox}
      detail={question.blocked || question.sandbox ? question.why : null}
      {...(question.note ? { note: question.note } : {})}
      {...(risky ? { risky } : {})}
      {...(keep ? { keep } : {})}
      busy={busy}
      error={error}
      keys={keys}
      collapsible={keys === "window"}
      onPick={(pick) => void answer(pick, always && !own)}
    />
  );
}
