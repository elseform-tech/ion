import type { IonClient } from "@ion/client/browser";
import { CalendarClock, Check } from "@ion/design-system";
import type { IonCard } from "@ion/schema";
import { useState } from "react";
import type { UndoOutcome } from "./ionTimeline.js";

type Props = {
  card: Extract<IonCard, { kind: "routineSaved" }>;
  client: IonClient;
  ionId: string;
  outcome: UndoOutcome | undefined;
};

export function SavedRoutine({ card, client, ionId, outcome }: Props) {
  const [pending, setPending] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [error, setError] = useState("");

  const undo = async () => {
    setPending(true);
    setError("");
    try {
      await client.call("routine.undo", { ionId, undoId: card.undoId });
      setRemoved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't undo the schedule");
    } finally {
      setPending(false);
    }
  };

  const done = outcome ?? (removed ? "removed" : undefined);
  return (
    <div className="ncard">
      <span className="aico sm">
        <CalendarClock aria-hidden="true" />
      </span>
      <div>
        <b>{card.title}</b>
        <div className="s">{card.when}</div>
      </div>
      {done ? (
        <div className="done" role="status">
          {done === "removed" ? <Check /> : null}
          {done === "removed" ? "Schedule removed" : "Schedule changed"}
        </div>
      ) : (
        <div className="acts">
          <button className="btn" type="button" disabled={pending} onClick={() => void undo()}>
            Undo
          </button>
          {error && <span role="alert">{error}</span>}
        </div>
      )}
    </div>
  );
}
