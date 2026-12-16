import type { IonClient } from "@ion/client/browser";
import { Spinner } from "@ion/design-system";
import { EV, type IonEvent, type NeedInfo } from "@ion/schema";
import { useEffect, useState } from "react";
import { QuestionBar } from "../chats/QuestionBar.js";
import { empty, type Item, reduce } from "../chats/timeline.js";

type Question = Extract<Item, { kind: "question" }>;
type Props = { client: IonClient; need: NeedInfo };

/** Read the original question, never guess scope or permissions from its preview. */
function questionOf(event: IonEvent, need: Pick<NeedInfo, "needId" | "chatId" | "runId">) {
  if (event.type !== EV.needRaised || event.chatId !== need.chatId || event.runId !== need.runId) return null;
  const item = reduce(empty(), event).items[0];
  return item?.kind === "question" && !item.resolved && item.needId === need.needId ? item : null;
}

function Review({ client, need }: Props) {
  const [question, setQuestion] = useState<Question | null>();
  const { needId, chatId, runId } = need;
  useEffect(() => {
    let current = true;
    void client
      .call("needs.question", { needId })
      .then((event) => {
        if (current) setQuestion(questionOf(event, { needId, chatId, runId }));
      })
      .catch(() => {
        if (current) setQuestion(null);
      });
    return () => {
      current = false;
    };
  }, [client, needId, chatId, runId]);
  if (question === undefined) return <Spinner label="Opening question" />;
  if (!question)
    return (
      <p className="note" role="alert">
        Question unavailable
      </p>
    );
  return <QuestionBar client={client} question={question} keys="focus" />;
}

export function NeedsReview(p: Props) {
  return <Review key={p.need.needId} {...p} />;
}
