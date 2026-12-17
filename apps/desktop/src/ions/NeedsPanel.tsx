import { ChevronDown, ChevronUp, MessageSquare, Pin } from "@ion/design-system";
import { type NeedInfo, type ConfirmationInfo, plainText, stripControl } from "@ion/schema";
import { type Ref, useImperativeHandle, useId, useState, useRef, useLayoutEffect } from "react";
import { projectName } from "../projectName.js";
import { FloatingNeeds } from "./FloatingNeeds.js";
import { Card, type CardProps } from "./IonCards.js";
import type { IonItem } from "./ionTimeline.js";
import { NeedsReview } from "./NeedsReview.js";

type Props = Omit<CardProps, "card"> & { items: IonItem[]; answeredIds: ReadonlySet<string> };
type Entry = {
  id: string;
  question: string;
  source: string;
  need?: NeedInfo;
  confirm?: ConfirmationInfo;
  line?: string | undefined;
};
const clean = (text: string) => plainText(stripControl(text));
function question(n: NeedInfo) {
  if (n.sandbox) return "Allow sandbox access?";
  if (n.blocked) return "Review a blocked tool call";
  return clean(n.summary) || "Review request";
}

function workerQuestions(p: Props): Entry[] {
  return (p.waiting ?? p.needs).map((n) => {
    const title = p.chats.find((c) => c.chatId === n.chatId)?.title;
    const source = [n.projectId && projectName(n.projectId), title && clean(title)]
      .filter(Boolean)
      .join(" · ");
    return { id: "need-" + n.needId, question: question(n), source, need: n };
  });
}

function pending(p: Props) {
  const entries = workerQuestions(p);
  const lines = new Map<string, string>();
  for (const m of p.items) {
    if (m.kind !== "ion") continue;
    const card = m.card;
    if (card?.kind === "confirm") lines.set(card.suggestionId, m.id);
    if (card?.kind === "verification" && card.clarification === "question" && !p.answeredIds.has(m.id))
      entries.push({
        id: "clarify-" + m.id,
        question: clean(m.text),
        source: projectName(card.projectId),
        line: m.id,
      });
  }
  appendConfirmations(entries, p, lines);
  return entries;
}
function appendConfirmations(entries: Entry[], p: Props, lines: Map<string, string>) {
  for (const confirm of p.confirmations ?? [])
    entries.push({
      id: "confirm-" + confirm.suggestionId,
      question: clean(confirm.question),
      source: confirm.ionId === "chief" ? "ion chief" : projectName(confirm.ionId),
      line: lines.get(confirm.suggestionId),
      confirm,
    });
}

function Row({ entry, select }: { entry: Entry; select: (entry: Entry) => void }) {
  const id = useId();
  return (
    <div className="pin">
      <MessageSquare />
      <span className="g" id={id}>
        <b>{entry.question}</b>
        <small>{entry.source}</small>
      </span>
      <button type="button" className="btn pri" aria-describedby={id} onClick={() => select(entry)}>
        {entry.confirm || entry.need?.sandbox || entry.need?.blocked ? "Review" : "Open"}
      </button>
    </div>
  );
}

function usePanel(p: Props, ref: Ref<NeedsHandle> | undefined) {
  const rows = pending(p);
  const { onClarifications } = p;
  useLayoutEffect(() => {
    onClarifications?.(rows.flatMap((row) => (!row.confirm && row.line ? [row.line] : [])));
  }, [rows, onClarifications]);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState("");
  useImperativeHandle(
    ref,
    () => ({
      openNeed(id) {
        setSelected("need-" + id);
        setOpen(true);
      },
    }),
    [setOpen, setSelected],
  );
  const current = rows.find((row) => row.id === selected);
  const action = useRef<HTMLButtonElement>(null);
  const view = open ? (current?.id ?? true) : false;
  const previous = useRef(view);
  const target = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (previous.current !== view) {
      const line = target.current ? document.getElementById("ion-line-" + target.current) : null;
      if (line) {
        line.scrollIntoView({ block: "center" });
        line.querySelector<HTMLElement>("textarea,button:not(:disabled)")?.focus({ preventScroll: true });
      } else action.current?.focus({ preventScroll: true });
      if (open) action.current?.closest(".pins")?.scrollTo?.(0, 0);
      target.current = null;
      previous.current = view;
    }
    if (selected && !current) setSelected("");
  }, [view, current, selected, open]);
  const select = (row: Entry) => {
    if (row.line) {
      target.current = row.line;
      setOpen(false);
    } else setSelected(row.id);
  };
  return { rows, action, open, setOpen, current, select, setSelected };
}

export type NeedsHandle = { openNeed: (id: string) => void };

export function NeedsPanel({ ref, ...p }: Props & { ref?: Ref<NeedsHandle> }) {
  const { rows, action, open, setOpen, current, select, setSelected } = usePanel(p, ref);
  const first = rows[0];
  if (!first) return null;
  const title = <Title count={rows.length} />;
  return (
    <FloatingNeeds open={open}>
      {!open && (
        <button
          ref={action}
          className="pins mini"
          type="button"
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          {title}
          <span className="sep" />
          <span className="peek">
            {current ? [current.question, current.source].filter(Boolean).join(" · ") : first.question}
          </span>
          <span className="sp" />
          <ChevronDown />
        </button>
      )}
      {(open || current) && (
        <div className="pins" hidden={!open} style={open ? undefined : { display: "none" }}>
          <Header
            action={open ? action : undefined}
            close={() => setOpen(false)}
            back={current ? () => setSelected("") : null}
          >
            {title}
          </Header>
          {current ? (
            <div key={current.id} className="pin-review">
              <small>{current.source}</small>
              <Review {...p} entry={current} />
            </div>
          ) : (
            rows.map((row) => <Row key={row.id} entry={row} select={select} />)
          )}
        </div>
      )}
    </FloatingNeeds>
  );
}

function Review({ entry, ...p }: Props & { entry: Entry }) {
  if (entry.need) return <NeedsReview need={entry.need} client={p.client} />;
  const owner = p.ions?.find((i) => i.ionId === entry.confirm?.ionId) ?? p.ion;
  if (entry.confirm) return <Card {...p} ion={owner} card={{ ...entry.confirm, kind: "confirm" }} />;
  return null;
}

function Header({
  action,
  close,
  back,
  children,
}: {
  action: React.RefObject<HTMLButtonElement | null> | undefined;
  close: () => void;
  back: (() => void) | null;
  children: React.ReactNode;
}) {
  return (
    <div className="pinh">
      {children}
      <span className="sp" />
      {back && (
        <button type="button" className="btn" onClick={back}>
          Back
        </button>
      )}
      <button
        type="button"
        className="ib"
        ref={action}
        aria-expanded={true}
        aria-label="Collapse"
        onClick={close}
      >
        <ChevronUp />
      </button>
    </div>
  );
}

function Title({ count }: { count: number }) {
  return (
    <>
      <Pin />
      <b>Needs you</b>
      <span className="ct">{count}</span>
    </>
  );
}
