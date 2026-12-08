import type { IonClient } from "@ion/client/browser";
import { Check, ChevronDown, ChevronUp, CircleAlert, MessageSquare, Pin } from "@ion/design-system";
import {
  type ChatInfo,
  type IonCard,
  type IonEvent,
  type IonInfo,
  type NeedInfo,
  plainText,
} from "@ion/schema";
import { useEffect, useState } from "react";
import { IonAvatar } from "./IonAvatar.js";
import { IonHead } from "./IonHead.js";
import { IonProgress } from "./IonProgress.js";
import { type IonItem, ionTimeline, latestThread, type UndoOutcome } from "./ionTimeline.js";
import { Markdown } from "../chats/Message.js";
import { PickedText } from "../chats/PickChips.js";
import { IonBox } from "./IonBox.js";
import { WorkBlock } from "../chats/Work.js";
import { QuestionCard } from "./QuestionCard.js";
import { RoutinePanel } from "./RoutinePanel.js";
import { SavedRoutine } from "./SavedRoutine.js";
import { SuggestionCard } from "./SuggestionCard.js";
import { ThreadLines, ThreadPeek } from "./ThreadLine.js";
import { projectName } from "../projectName.js";

/** An ion's chat, live: its backlog, then each new line. */
function useIonChat(client: IonClient, ionId: string): IonItem[] {
  const [events, setEvents] = useState<IonEvent[]>([]);
  useEffect(() => {
    setEvents([]);
    let stop: (() => void) | undefined;
    let gone = false;
    void client
      .subscribe({ chatId: `ion:${ionId}` }, (e) => {
        if (!gone) setEvents((xs) => [...xs, e]);
      })
      .then(
        (s) => {
          if (gone) s();
          else stop = s;
        },
        () => {},
      );
    return () => {
      gone = true;
      stop?.();
    };
  }, [client, ionId]);
  return ionTimeline(events);
}

type CardProps = {
  card: IonCard;
  chats: ChatInfo[];
  needs: NeedInfo[];
  /**
   * Every question waiting on you, in any chat (the question box redesign tour, 2026-11-30: a card for a question in
   * a chat you started read "Answered" while it still waited, since `needs` holds only chats ions started).
   */
  waiting?: NeedInfo[];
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

/** What needs you, pinned atop ion chief's chat (the lab's): one quiet line until you open it. */
function Pins({ needs, onOpenChat }: { needs: NeedInfo[]; onOpenChat: (chatId: string) => void }) {
  const [open, setOpen] = useState(false);
  const first = needs[0];
  if (!first) return null;
  if (!open)
    return (
      <button className="pins mini" type="button" aria-expanded={false} onClick={() => setOpen(true)}>
        <Pin />
        <b>Needs you</b>
        <span className="ct">{needs.length}</span>
        <span className="sep" />
        <span className="peek">{plainText(first.summary)}</span>
        <span className="sp" />
        <ChevronDown />
      </button>
    );
  return (
    <div className="pins">
      <div className="pinh">
        <Pin />
        <b>Needs you</b>
        <span className="ct">{needs.length}</span>
        <span className="sp" />
        <button className="ib" type="button" aria-label="Collapse" onClick={() => setOpen(false)}>
          <ChevronUp />
        </button>
      </div>
      {needs.map((n) => (
        <div className="pin" key={n.needId}>
          <MessageSquare />
          <span className="g">
            <b>{plainText(n.summary)}</b>
            <small>{n.projectId && projectName(n.projectId)}</small>
          </span>
          <span />
          <span />
          <button className="btn pri" type="button" onClick={() => onOpenChat(n.chatId)}>
            Open
          </button>
        </div>
      ))}
    </div>
  );
}

/** Your answer to a card (keep or not), sent once; what you answered, and why it didn't go through. */
function useAnswer(client: CardProps["client"], suggestionId: string, answered: boolean | undefined) {
  const [done, setDone] = useState<boolean | null>(answered ?? null);
  const [error, setError] = useState<string | null>(null);
  const answer = (keep: boolean) =>
    void client.call("suggestion.answer", { suggestionId, keep }).then(
      () => setDone(keep),
      (e: unknown) => setError(e instanceof Error ? e.message : "Something went wrong"),
    );
  return { done, error, answer };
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
  const { done, error, answer } = useAnswer(p.client, p.suggestionId, answered);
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
          <button className="btn" type="button" onClick={() => answer(false)}>
            {p.no}
          </button>
          <button className="btn pri" type="button" onClick={() => answer(true)}>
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
const DONE: Record<string, string> = { Save: "Saved", Run: "Started", Create: "Created" };

/** A one-click confirm (security scan, 2026-11-24): what an ion's model can't do alone waits for your click. */
function Confirm({ card, ...p }: CardProps & { card: Extract<IonCard, { kind: "confirm" }> }) {
  return (
    <AnswerCard
      {...p}
      suggestionId={card.suggestionId}
      title={plainText(card.question)}
      no="Not now"
      yes={card.yes}
      took={DONE[card.yes] ?? "Done"}
    />
  );
}

function Card(p: CardProps) {
  if (p.card.kind === "threads")
    return (
      <ThreadLines
        client={p.client}
        threads={p.card.threads}
        chats={p.chats}
        ions={p.ions}
        peek={p.peek}
        onPeek={p.onPeek}
      />
    );
  if (p.card.kind === "suggest") return <Suggest {...p} card={p.card} />;
  if (p.card.kind === "confirm") return <Confirm {...p} card={p.card} />;
  if (p.card.kind === "question") {
    const chatId = p.card.chatId;
    return (
      <QuestionCard
        {...p}
        needs={p.waiting ?? p.needs}
        card={p.card}
        onPeek={p.chats.some((c) => c.chatId === chatId) ? p.onPeek : undefined}
      />
    );
  }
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
  if (p.card.kind === "routine" || p.card.kind === "stalled" || p.card.kind === "todo")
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

const ownWords = (c?: IonCard) =>
  c?.kind === "routine" ||
  c?.kind === "routineSaved" ||
  c?.kind === "stalled" ||
  c?.kind === "todo" ||
  c?.kind === "confirm" ||
  c?.kind === "question";
const ions = (m: IonItem | undefined) => m !== undefined && m.kind !== "you";
function unquote(text: string): string {
  const clean = plainText(text).trim();
  let start = 0;
  let end = clean.length;
  while (start < end && `“"'‘*`.includes(clean[start]!)) start++;
  while (end > start && `”"'’*`.includes(clean[end - 1]!)) end--;
  return clean.slice(start, end).trim();
}

function isQuestionEcho(
  m: Extract<IonItem, { kind: "ion" }>,
  previous: IonItem | undefined,
  questions: Map<string, Set<string>>,
): boolean {
  if (m.card || m.notice || !m.replyTurn) return false;
  const text = unquote(m.text);
  if (questions.get(m.replyTurn)?.has(text)) return true;
  const legacy = previous?.kind === "ion" && !previous.questionTurn ? previous.card : undefined;
  return legacy?.kind === "question" && unquote(legacy.question) === text;
}

/** Show a question once when the same turn both opens its card and repeats its wording. */
function withoutQuestionEchoes(items: IonItem[]): IonItem[] {
  const questions = new Map<string, Set<string>>();
  return items.flatMap((m, i): IonItem[] => {
    if (m.kind !== "ion") return [m];
    if (m.card?.kind === "question" && m.questionTurn) {
      const shown = questions.get(m.questionTurn) ?? new Set();
      shown.add(unquote(m.card.question));
      questions.set(m.questionTurn, shown);
    }
    if (!isQuestionEcho(m, items[i - 1], questions)) return [m];
    return m.work?.ended ? [{ kind: "work", work: m.work }] : [];
  });
}

type LineProps = Omit<CardProps, "card"> & { m: Exclude<IonItem, { kind: "you" }>; last: boolean };

function IonCopy({ m }: Pick<LineProps, "m">) {
  if (m.kind !== "ion" || !m.text || ownWords(m.card)) return null;
  return (
    <div className={m.notice ? "note" : "bi"}>
      <Markdown text={m.text} htmlAsText />
    </div>
  );
}

/** One of the ion's lines, with the avatar on the last line and finished work below the reply. */
function IonLine({ m, last, ...p }: LineProps) {
  const w = m.work;
  if (m.kind === "work" && !m.work.ended) return null;
  const notice = m.kind === "ion" && m.notice;
  return (
    <div className="bm">
      {last && !notice ? <IonAvatar ion={p.ion} /> : <span />}
      <div>
        <IonCopy m={m} />
        {m.kind === "ion" && m.card && (
          <Card
            {...p}
            card={m.card}
            {...(m.answered !== undefined ? { answered: m.answered } : {})}
            {...(m.muted ? { muted: m.muted } : {})}
            {...(m.undo ? { undo: m.undo } : {})}
          />
        )}
        {w?.ended && <WorkBlock w={w} />}
      </div>
    </div>
  );
}

/** The bubbles: yours on the right; the ion's on the left, its avatar on the last of a run of its lines. */
function Bubbles(p: { items: IonItem[] } & Omit<CardProps, "card">) {
  const work = p.items.findLast((item) => item.kind === "work");
  const lines = withoutQuestionEchoes(p.items);
  const lastMessage = p.items.findLastIndex((item) => item.kind === "you");
  return (
    <div className="bubbles">
      {p.ion.ionId === "chief" && <Pins needs={p.needs} onOpenChat={p.onOpenChat} />}
      <div className="bcol">
        {lines.map((m, i) => {
          if (m.kind === "you")
            return (
              <div className="bu" key={i}>
                <PickedText text={m.text} picked={m.picked} />
              </div>
            );
          return (
            <IonLine key={m.kind === "ion" ? m.id : m.work.runId} {...p} m={m} last={!ions(lines[i + 1])} />
          );
        })}
        {(p.ion.thinking || (work && !work.work.ended)) && (
          <IonProgress key={lastMessage} ion={p.ion} work={work?.work} />
        )}
      </div>
    </div>
  );
}

function useIonSidePanel(items: IonItem[], chats: ChatInfo[]) {
  const [peek, setPeek] = useState<string | null>(null);
  const [routines, setRoutines] = useState(false);
  // The thread its panel shows when you open it from the header: the one you last looked at, else the latest.
  const [last, setLast] = useState<string | null>(null);
  const latest = latestThread(items);
  const open = peek ? chats.find((c) => c.chatId === peek) : undefined;
  const show = (chatId: string | null) => {
    setPeek(chatId);
    setRoutines(false);
    if (chatId) setLast(chatId);
  };
  const toggle = (chatId: string) => show(peek === chatId ? null : chatId);
  const again = last ?? latest;
  const panel = again ? { open: Boolean(open), toggle: () => show(open ? null : again) } : undefined;
  const toggleRoutines = () => {
    setPeek(null);
    setRoutines(!routines);
  };
  return { open, peek, panel, routines, toggle, toggleRoutines, show };
}

/**
 * An ion's chat, as the lab's `.ichat`: its header, the bubbles, the message box; a thread it started opens beside
 * it, like a chat's side panel.
 */
export function IonChat(p: Omit<CardProps, "card" | "peek" | "onPeek">) {
  const items = useIonChat(p.client, p.ion.ionId);
  const { open, peek, panel, routines, toggle, toggleRoutines, show } = useIonSidePanel(items, p.chats);
  return (
    <section className={`ichat${open || routines ? " peek" : ""}`}>
      <IonHead
        client={p.client}
        ion={p.ion}
        chats={p.chats}
        onOpenChat={p.onOpenChat}
        routines={{ open: routines, toggle: toggleRoutines, count: p.routineCount ?? 0 }}
        {...(panel ? { panel } : {})}
      />
      <Bubbles items={items} {...p} peek={open ? peek : null} onPeek={toggle} />
      <IonBox client={p.client} ion={p.ion} routineProject={p.routineProject} />
      {routines && (
        <RoutinePanel
          client={p.client}
          ionId={p.ion.ionId}
          onClose={toggleRoutines}
          onChanged={p.onRoutinesChanged}
        />
      )}
      {open && (
        <ThreadPeek
          key={open.chatId}
          client={p.client}
          chat={open}
          ion={p.ions.find((i) => i.ionId === open.projectId)}
          onClose={() => show(null)}
          onOpenChat={p.onOpenChat}
        />
      )}
    </section>
  );
}
