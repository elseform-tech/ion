import { ApiCallError, type IonClient } from "@ion/client/browser";
import { Check } from "@ion/design-system";
import { type IonCard, type IonInfo, type NeedInfo, stripControl } from "@ion/schema";
import { useState } from "react";
import { type QOption, type QPick, QuestionBox } from "../chats/QuestionBox.js";
import { Rich } from "../chats/Rich.js";
import { projectName } from "../projectName.js";
import { IonAvatar } from "./IonAvatar.js";

type Question = Extract<IonCard, { kind: "question" }>;

/** The card's options as the chat's box draws them; a card from before has the labels alone. */
const optionsOf = (card: Question): QOption[] =>
  card.choices.map((c) =>
    typeof c === "string"
      ? { label: stripControl(c) }
      : {
          label: stripControl(c.label),
          ...(c.consequence ? { consequence: stripControl(c.consequence) } : {}),
          ...(c.recommended ? { recommended: true } : {}),
        },
  );

/**
 * A question waiting on you, shown in an ion's thread when you asked about it (Plan 26, 2026-11-30), drawn as its
 * chat's box draws it (the question box redesign, the user, 2026-11-30): your click, a number pressed twice, or your
 * own words answer it where it waits (need.answer). Once it no longer waits, the card says so. The ion never answers it.
 */
export function QuestionCard(p: { card: Question; ion: IonInfo; needs: NeedInfo[]; client: IonClient }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const options = optionsOf(p.card);
  const waiting = p.needs.some((n) => n.needId === p.card.needId);
  const answer = (pick: QPick) => {
    setError(null);
    setBusy(true);
    const label = "choice" in pick ? (options[pick.choice - 1]?.label ?? "") : pick.text;
    void p.client
      .call("need.answer", { needId: p.card.needId, ...pick, scope: "chat" })
      .then(
        () => setPicked(label),
        (e: unknown) => setError(e instanceof ApiCallError ? e.message : "Something went wrong"),
      )
      .finally(() => setBusy(false));
  };
  const question = stripControl(p.card.question);
  return (
    <div className="qcard">
      <IonAvatar ion={p.ion} />
      {waiting && picked === null ? (
        <QuestionBox
          question={question}
          options={options}
          typed={Boolean(p.card.typed)}
          note={projectName(p.card.projectId)}
          busy={busy}
          error={error}
          keys="focus"
          onPick={answer}
        />
      ) : (
        <div className="qbox done">
          <p className="qtext">
            <Rich text={question} />
          </p>
          <div className="qdone" role={picked === null ? undefined : "status"}>
            <Check />
            <div>
              <div>{picked ?? "Answered"}</div>
              {picked !== null && <div>Answer sent to the chat</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
