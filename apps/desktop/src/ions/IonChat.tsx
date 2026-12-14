import { ClarificationAnswer } from "./ClarificationAnswer.js";
import { Card, type CardProps } from "./IonCards.js";
import type { IonClient } from "@ion/client/browser";
import { ChevronDown, ChevronUp, MessageSquare, Pin } from "@ion/design-system";
import { type ChatInfo, type IonCard, type IonEvent, type NeedInfo, plainText } from "@ion/schema";
import { Fragment, useEffect, useState } from "react";
import { IonAvatar } from "./IonAvatar.js";
import { IonHead } from "./IonHead.js";
import { IonProgress, IonStatus } from "./IonProgress.js";
import { reviewRows } from "./reviewRows.js";
import { type IonItem, ionTimeline, latestThread } from "./ionTimeline.js";
import { Markdown } from "../chats/Message.js";
import { useFollow } from "../chats/ChatView.js";
import { PickedText } from "../chats/PickChips.js";
import { IonBox } from "./IonBox.js";
import { WorkBlock } from "../chats/Work.js";
import { RoutinePanel } from "./RoutinePanel.js";
import { ThreadPeek } from "./ThreadLine.js";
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

type LineProps = Omit<CardProps, "card"> & {
  m: Exclude<IonItem, { kind: "you" }>;
  last: boolean;
  clarificationAnswered?: boolean;
};

function IonCopy({ m }: Pick<LineProps, "m">) {
  if (m.kind !== "ion" || !m.text || ownWords(m.card)) return null;
  const paragraph = m.text.indexOf("\n\n");
  const fold = m.card?.kind === "chiefReview" && m.text.length > 1200 && paragraph > 0;
  return (
    <div className={m.notice ? "note" : "bi"}>
      <Markdown text={fold ? m.text.slice(0, paragraph) : m.text} htmlAsText />
      {fold && (
        <details className="review-detail">
          <summary>Review evidence</summary>
          <Markdown text={m.text.slice(paragraph + 2)} htmlAsText />
        </details>
      )}
    </div>
  );
}

function VerificationMessage({
  m,
  card,
  ...p
}: Omit<LineProps, "m" | "last"> & {
  m: Extract<IonItem, { kind: "ion" }>;
  card: Extract<IonCard, { kind: "verification" }>;
}) {
  const name = (id: string) =>
    id === "chief" ? "ion chief" : projectName(id, p.ions.find((ion) => ion.ionId === id)?.name);
  const upstream = name(card.upstreamId);
  const label = card.request ? `${name(card.projectId)} asked ${upstream}` : upstream;
  if (card.clarification) {
    return (
      <>
        <div className="note">
          {card.clarification === "question"
            ? `Clarification for ${name(card.projectId)}`
            : "Your answer · via ion chief"}
        </div>
        <IonCopy m={m} />
        {card.clarification === "question" && p.ion.ionId === "chief" && !p.clarificationAnswered && (
          <ClarificationAnswer client={p.client} id={m.id} />
        )}
      </>
    );
  }
  return (
    <>
      <div className="note">
        {label}
        {card.upstreamId !== "chief" && " · via ion chief"}
      </div>
      <IonCopy m={m} />
    </>
  );
}

function IonMessage({ m, ...p }: Omit<LineProps, "m" | "last"> & { m: Extract<IonItem, { kind: "ion" }> }) {
  const { card } = m;
  if (!card) return <IonCopy m={m} />;
  if (card.kind === "verification") return <VerificationMessage {...p} m={m} card={card} />;
  const before = card.kind === "projectReport" || card.kind === "chiefReview";
  const displayed = (
    <Card
      {...p}
      card={card}
      {...(m.answered !== undefined ? { answered: m.answered } : {})}
      {...(m.muted ? { muted: m.muted } : {})}
      {...(m.undo ? { undo: m.undo } : {})}
    />
  );
  return (
    <>
      {before && displayed}
      <IonCopy m={m} />
      {!before && displayed}
    </>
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
        {m.kind === "ion" && <IonMessage m={m} {...p} />}
        {w?.ended && <WorkBlock w={w} />}
      </div>
    </div>
  );
}

/** The bubbles: yours on the right; the ion's on the left, its avatar on the last of a run of its lines. */
function Bubbles(p: { items: IonItem[] } & Omit<CardProps, "card">) {
  const work = p.items.findLast((item) => item.kind === "work");
  const lines = withoutQuestionEchoes(p.items);
  const answered = new Set(
    lines.flatMap((m) =>
      m.kind === "ion" && m.card?.kind === "verification" && m.card.clarification === "answer"
        ? [m.card.requestId]
        : [],
    ),
  );
  const follow = useFollow(lines.length);
  const { rows, reports, active } = reviewRows(lines, p.ion.reviewProgress);
  const lastMessage = p.items.findLastIndex((item) => item.kind === "you");
  const inProgress = p.ion.thinking || (work && !work.work.ended);
  return (
    <div className="bubbles" {...follow}>
      {p.ion.ionId === "chief" && <Pins needs={p.needs} onOpenChat={p.onOpenChat} />}
      <div className="bcol">
        {lines.map((m, i) => {
          if (m.kind === "you")
            return (
              <div className="bu" key={i}>
                <PickedText text={m.text} picked={m.picked} />
              </div>
            );
          const review = rows.get(i);
          const answerId = m.kind === "ion" ? m.id : "";
          return (
            <Fragment key={m.kind === "ion" ? m.id : m.work.runId}>
              <IonLine
                {...p}
                m={m}
                clarificationAnswered={answered.has(answerId)}
                last={!review && !ions(lines[i + 1])}
                verifying={active.has(answerId)}
                reported={reports.get(answerId)?.received}
              />
              {review && <IonStatus ion={p.ion} {...review} />}
            </Fragment>
          );
        })}
        {inProgress && !p.ion.reviewProgress?.some(({ phase }) => phase !== "waiting") && (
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
