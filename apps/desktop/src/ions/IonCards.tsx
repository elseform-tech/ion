import type { IonClient } from "@ion/client/browser";
import { Check, CircleAlert } from "@ion/design-system";
import {
  type ChatInfo,
  type ConfirmationInfo,
  type IonCard,
  type IonInfo,
  type NeedInfo,
  plainText,
} from "@ion/schema";
import { useState } from "react";
import { IonAvatar } from "./IonAvatar.js";
import type { UndoOutcome } from "./ionTimeline.js";
import { QuestionCard } from "./QuestionCard.js";
import { SavedRoutine } from "./SavedRoutine.js";
import { SuggestionCard } from "./SuggestionCard.js";
import { ThreadLines } from "./ThreadLine.js";

export type CardProps = {
  card: IonCard;
  verifying?: boolean | undefined;
  reported?: ReadonlySet<string> | undefined;
  chats: ChatInfo[];
  needs: NeedInfo[];
  /**
   * Every question waiting on you, in any chat (the question box redesign tour, 2026-11-30: a card for a question in
   * a chat you started read "Answered" while it still waited, since `needs` holds only chats ions started).
   */
  waiting?: NeedInfo[];
  confirmations?: ConfirmationInfo[];
  onClarifications?: (ids: string[]) => void;
  ion: IonInfo;
  /** Every ion, for the avatars on a fan-out card. */
  ions: IonInfo[];
  client: IonClient;
  onOpenChat: (chatId: string) => void;
  onRoutinesChanged?: () => void;
  routineCount?: number;
  routineProject?: string | null;
  /** The thread open beside the chat, if any; `onPeek` opens one there. */
  peek: string | null;
  onPeek: (chatId: string) => void;
  /** A suggestion card's recorded answer, when you've given it. */
  answered?: boolean | "failed";
  muted?: true;
  undo?: UndoOutcome;
};

/** Your answer to a card (keep or not), sent once; what you answered, and why it didn't go through. */
function useAnswer(client: CardProps["client"], suggestionId: string, answered: boolean | undefined) {
  const [done, setDone] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const answer = (keep: boolean) => {
    if (pending) return;
    setPending(true);
    void client
      .call("suggestion.answer", { suggestionId, keep })
      .then(
        () => setDone(keep),
        (e: unknown) => setError(e instanceof Error ? e.message : "Something went wrong"),
      )
      .finally(() => setPending(false));
  };
  return { done: answered ?? done, error: answered === undefined ? error : null, answer, pending };
}

/**
 * A card you answer with one click: its words, No (or Not now) and its button; once answered, what you chose. Used
 * by ion's "always?" suggestion and by a confirm (security scan, 2026-11-24).
 */
function AnswerCard(
  p: Pick<CardProps, "ion" | "client" | "answered"> & {
    suggestionId: string;
    title: string;
    sub?: string;
    no: string;
    yes: string;
    took: string;
  },
) {
  const answered = typeof p.answered === "boolean" ? p.answered : undefined;
  const { done, error, answer, pending } = useAnswer(p.client, p.suggestionId, answered);
  if (error || p.answered === "failed")
    return <div className="note">{error ?? "That didn’t go through."}</div>;
  return (
    <div className="ncard">
      <IonAvatar ion={p.ion} />
      <div>
        <b>{p.title}</b>
        {p.sub && <div className="s">{p.sub}</div>}
      </div>
      {done === null ? (
        <div className="acts">
          <span className="sp" />
          <button className="btn" type="button" disabled={pending} onClick={() => answer(false)}>
            {p.no}
          </button>
          <button className="btn pri" type="button" disabled={pending} onClick={() => answer(true)}>
            {p.yes}
          </button>
        </div>
      ) : (
        <div className="done">
          {done ? <Check /> : null}
          {done ? p.took : "Not now"}
        </div>
      )}
    </div>
  );
}

/** ion's "always?" suggestion: No or Keep; once answered, it says so. */
function Suggest({ card, ...p }: CardProps & { card: Extract<IonCard, { kind: "suggest" }> }) {
  return (
    <AnswerCard
      {...p}
      suggestionId={card.suggestionId}
      title={card.choice}
      sub={plainText(card.question)}
      no="No"
      yes="Keep"
      took="Always, for this project"
    />
  );
}

/** What a confirm's button did, said once you clicked it. */
const DONE: Record<string, string> = { Save: "Saved", Run: "Started", Create: "Created", Ask: "Sent" };

/** A one-click confirm (security scan, 2026-11-24): what an ion's model can't do alone waits for your click. */
function Confirm({ card, ...p }: CardProps & { card: Extract<IonCard, { kind: "confirm" }> }) {
  return (
    <AnswerCard
      {...p}
      suggestionId={card.suggestionId}
      title={plainText(card.question)}
      sub={card.detail}
      no="Not now"
      yes={card.yes}
      took={DONE[card.yes] ?? "Done"}
    />
  );
}

export function Card(p: Omit<CardProps, "card"> & { card: Exclude<IonCard, { kind: "verification" }> }) {
  if (p.card.kind === "chiefReview") return <div className="ion-sr-only">ion chief’s review</div>;
  if (p.card.kind === "threads") return <ThreadLines {...p} threads={p.card.threads} />;
  if (p.card.kind === "projectReport") return <ThreadLines {...p} threads={[p.card]} evidence />;
  if (p.card.kind === "suggest") return <Suggest {...p} card={p.card} />;
  if (p.card.kind === "confirm") return <Confirm {...p} card={p.card} />;
  if (p.card.kind === "question") return <ChatQuestion {...p} card={p.card} />;
  if (p.card.kind === "routineSaved")
    return (
      <SavedRoutine
        key={p.card.undoId}
        card={p.card}
        client={p.client}
        ionId={p.ion.ionId}
        outcome={p.undo}
      />
    );
  if (p.card.kind !== "flag")
    return (
      <SuggestionCard {...p} card={p.card} answered={p.answered === "failed" ? undefined : p.answered} />
    );
  return (
    <div className="note">
      <CircleAlert />
      {`${p.card.failed} failed runs`}
    </div>
  );
}

function ChatQuestion(p: CardProps & { card: Extract<IonCard, { kind: "question" }> }) {
  const hasChat = p.chats.some((chat) => chat.chatId === p.card.chatId);
  return <QuestionCard {...p} needs={p.waiting ?? p.needs} onPeek={hasChat ? p.onPeek : undefined} />;
}
