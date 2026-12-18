import { AgentSetup } from "../AgentSetup.js";
import { ClarificationAnswer } from "./ClarificationAnswer.js";
import { Card, type CardProps } from "./IonCards.js";
import type { IonClient } from "@ion/client/browser";
import { type NeedsHandle, NeedsPanel } from "./NeedsPanel.js";
import { type ChatInfo, type IonCard, type IonEvent, type NeedInfo, plainText } from "@ion/schema";
import { Fragment, useEffect, useState, useRef } from "react";
import { foldedReports, handoffs, IonHandoff } from "./IonHandoff.js";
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

const ownWords = (c?: IonCard) =>
  c?.kind === "routine" ||
  c?.kind === "routineSaved" ||
  c?.kind === "stalled" ||
  c?.kind === "todo" ||
  c?.kind === "confirm" ||
  c?.kind === "question";
type Said = Extract<IonItem, { kind: "ion" }>;

// Historical handoff copy carries no answer. Keep mixed replies in full.
const dispatch =
  /^(?:I started (?:one chat|\d+ chats)\.(?: I[’']ll review the project reports when they[’']re ready\.)?|Asked \d+ projects?\.)$/;
function presentation(m: IonItem | undefined) {
  if (m?.kind !== "ion" || !m.text || ownWords(m.card)) return null;
  if (m.notice) return "note";
  if (m.card?.kind === "threads") {
    if (dispatch.test(m.text)) return null;
    return m.text.startsWith("From ion: ") ? null : "bi";
  }
  return !m.card || m.card.kind === "chiefReview" || m.card.kind === "projectReport" ? "bi" : "ion-result";
}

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
  first: boolean;
  clarificationAnswered?: boolean;
};

function IonCopy({ m }: { m: Said }) {
  const style = presentation(m);
  if (!style) return null;
  if (m.notice && m.text === "No providers available")
    return (
      <div className="note">
        <AgentSetup />
      </div>
    );
  const paragraph = m.text.indexOf("\n\n");
  const fold = m.card?.kind === "chiefReview" && m.text.length > 1200 && paragraph > 0;
  return (
    <div className={style}>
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
}: Omit<LineProps, "m" | "first"> & {
  m: Extract<IonItem, { kind: "ion" }>;
  card: Extract<IonCard, { kind: "verification" }>;
}) {
  const name = (id: string) =>
    id === "chief" ? "ion chief" : projectName(id, p.ions.find((ion) => ion.ionId === id)?.name);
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
  return null;
}

function IonMessage({ m, ...p }: Omit<LineProps, "m" | "first"> & { m: Extract<IonItem, { kind: "ion" }> }) {
  const { card } = m;
  if (!card) return <IonCopy m={m} />;
  if (card.kind === "verification") return <VerificationMessage {...p} m={m} card={card} />;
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
      <IonCopy m={m} />
      {displayed}
    </>
  );
}

/** One of the ion's lines, with the avatar beside the first reply and finished work below the reply. */
function IonLine({ m, first, ...p }: LineProps) {
  const w = m.work;
  if (m.kind === "work" && !m.work.ended) return null;
  return (
    <div className="bm" id={m.kind === "ion" ? "ion-line-" + m.id : undefined}>
      {first ? <IonAvatar ion={p.ion} /> : <span />}
      <div>
        {m.kind === "ion" && <IonMessage m={m} {...p} />}
        {w?.ended && <WorkBlock w={w} />}
      </div>
    </div>
  );
}

function answeredQuestions(lines: IonItem[]) {
  return new Set(
    lines.flatMap((m) =>
      m.kind === "ion" &&
      m.card?.kind === "verification" &&
      m.card.clarification === "answer" &&
      m.card.requestId
        ? [m.card.requestId]
        : [],
    ),
  );
}

const dayLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

function UserTurn({ m }: { m: Extract<IonItem, { kind: "you" }> }) {
  const at = new Date(m.ts);
  return (
    <>
      {Number.isFinite(at.getTime()) && (
        <time className="ion-time" dateTime={m.ts} title={at.toString()}>
          {m.startsDay && dayLabel.format(at) + " · "}
          {at.toTimeString().slice(0, 5)}
        </time>
      )}
      <div className="bu">
        <PickedText text={m.text} picked={m.picked} />
      </div>
    </>
  );
}

function HandoffLine({
  requests,
  background,
  panel,
  items,
  review,
  ...p
}: Omit<CardProps, "card"> & {
  items: Said[];
  review: ReturnType<typeof reviewRows>;
  requests: NeedInfo[];
  background: Set<string>;
  panel: React.RefObject<NeedsHandle | null>;
}) {
  const guides = requests.map((n) => {
    const name = projectName(n.projectId!, p.ions.find((i) => i.ionId === n.projectId)?.name);
    const open = () => {
      if (panel.current) panel.current.openNeed(n.needId);
      else if (p.peek !== n.chatId) p.onPeek(n.chatId);
    };
    return (
      <button type="button" className="ion-guide" key={n.needId} onClick={open}>
        {name} needs you
      </button>
    );
  });
  const folded = foldedReports(items, review, background);
  const replies = items.filter((m) => presentation(m) === "bi" && !folded.has(m.id));
  return (
    <div className="bm">
      {replies.length ? <IonAvatar ion={p.ion} /> : <span />}
      <div>
        {replies.map((m) => (
          <div className="ion-return" id={"ion-line-" + m.id} key={m.id}>
            {m.card?.kind === "chiefReview" && <span className="ion-sr-only">ion chief’s review</span>}
            <IonCopy m={m} />
          </div>
        ))}
        <IonHandoff {...p} items={items} review={review} folded={folded} guides={guides} />
      </div>
    </div>
  );
}

/** The bubbles: yours on the right; the ion's on the left, the avatar stays beside the first reply. */
function Bubbles(p: { items: IonItem[] } & Omit<CardProps, "card">) {
  const work = p.items.findLast((item) => item.kind === "work");
  const lines = withoutQuestionEchoes(p.items);
  const answered = answeredQuestions(lines);
  const follow = useFollow(lines.length);
  const review = reviewRows(lines, p.ion.reviewProgress);
  const panel = useRef<NeedsHandle>(null);
  const groups = handoffs(lines, p.waiting ?? p.needs);
  const lastMessage = p.items.findLastIndex((item) => item.kind === "you");
  const inProgress = p.ion.thinking || (work && !work.work.ended);
  const chat = (
    <div className="bubbles" {...follow}>
      <div className="bcol">
        {lines.map((m, i) => {
          if (m.kind === "you") return <UserTurn m={m} key={i} />;
          const group = groups.get(i);
          if (group && group.last !== i) return null;
          const status = review.rows.get(i);
          if (group)
            return (
              <Fragment key={group.items[0]?.id}>
                <HandoffLine {...p} {...group} panel={panel} review={review} />
                {status && <IonStatus ion={p.ion} {...status} />}
              </Fragment>
            );
          return (
            <IonLine
              key={m.kind === "ion" ? m.id : m.work.runId}
              {...p}
              m={m}
              clarificationAnswered={m.kind === "ion" && answered.has(m.id)}
              first={presentation(m) === "bi" && presentation(lines[i - 1]) !== "bi"}
            />
          );
        })}
        {inProgress && !p.ion.reviewProgress?.some(({ phase }) => phase !== "waiting") && (
          <IonProgress key={lastMessage} ion={p.ion} work={work?.work} />
        )}
      </div>
    </div>
  );
  if (p.ion.ionId !== "chief") return chat;
  return (
    <div className="needs-host">
      <NeedsPanel ref={panel} {...p} items={lines} answeredIds={answered} />
      {chat}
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
