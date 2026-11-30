import { ApiCallError, type IonClient } from "@ion/client/browser";
import { Check } from "@ion/design-system";
import { type IonCard, type IonInfo, type NeedInfo, stripControl } from "@ion/schema";
import { useState } from "react";
import { IonAvatar } from "./IonAvatar.js";

type Question = Extract<IonCard, { kind: "question" }>;

/**
 * A question waiting on you, shown in an ion's thread when you asked about it (Plan 26, 2026-11-30): its own question
 * and choices; your click answers it where it waits (need.answer, as its chat's question bar does). Once it no longer
 * waits, the card says so. The ion never answers it.
 */
export function QuestionCard(p: { card: Question; ion: IonInfo; needs: NeedInfo[]; client: IonClient }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const waiting = p.needs.some((n) => n.needId === p.card.needId);
  const answer = (i: number) => {
    setError(null);
    void p.client.call("need.answer", { needId: p.card.needId, choice: i + 1, scope: "chat" }).then(
      () => setPicked(p.card.choices[i] ?? ""),
      (e: unknown) => setError(e instanceof ApiCallError ? e.message : "Something went wrong"),
    );
  };
  return (
    <div className="ncard">
      <IonAvatar ion={p.ion} />
      <div>
        <b>{stripControl(p.card.question)}</b>
        <div className="s">{p.card.projectId}</div>
      </div>
      {waiting && picked === null ? (
        <div className="acts">
          <span className="sp" />
          {p.card.choices.map((c, i) => (
            <button key={c} className="btn" type="button" onClick={() => answer(i)}>
              {stripControl(c)}
            </button>
          ))}
        </div>
      ) : (
        <div className="done">
          <Check />
          {picked ?? "Answered"}
        </div>
      )}
      {error && <div className="note">{error}</div>}
    </div>
  );
}
