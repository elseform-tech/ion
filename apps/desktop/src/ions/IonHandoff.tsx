import { Wrench } from "@ion/design-system";
import type { IonCard, NeedInfo } from "@ion/schema";
import { Fragment, type ReactNode } from "react";
import { Markdown } from "../chats/Message.js";
import { workSeconds } from "../chats/steps.js";
import { doneLabel, WorkDisclosure, WorkSteps } from "../chats/Work.js";
import { projectName } from "../projectName.js";
import { IonRoute } from "./IonAvatar.js";
import { Card, type CardProps } from "./IonCards.js";
import type { IonItem } from "./ionTimeline.js";
import type { reviewRows } from "./reviewRows.js";

type Said = Extract<IonItem, { kind: "ion" }>;
type Review = ReturnType<typeof reviewRows>;
type Context = Omit<CardProps, "card"> & { review: Review; folded: Set<string> };
type Group = { items: Said[]; last: number; requests: NeedInfo[]; background: Set<string> };
const assigned = (m: Said) => (m.card?.kind === "threads" ? m.card.threads.map((t) => t.chatId) : []);
const isRoute = (c: IonCard | undefined, continuing: boolean) =>
  (continuing && c?.kind === "chiefReview") ||
  c?.kind === "threads" ||
  c?.kind === "projectReport" ||
  (c?.kind === "verification" && !c.clarification);

// Keep contiguous exchanges together. A user prompt or an actionable card always starts a new row.
export function handoffs(lines: IonItem[], needs: NeedInfo[]) {
  const owner = new Map<string, Group>();
  const background = new Set(
    lines.flatMap((m) =>
      m.kind === "ion" && (m.notice || m.text.startsWith("From ion: ")) ? assigned(m) : [],
    ),
  );
  const shown = new Set<string>();
  const groups = new Map<number, Group>();
  let current: Group | undefined;
  for (const [i, m] of lines.entries()) {
    if (m.kind === "ion" && m.card?.kind === "question") shown.add(m.card.needId);
    if (m.kind !== "ion" || !isRoute(m.card, !!current)) {
      current = undefined;
      continue;
    }
    current ??= { items: [], last: i, requests: [], background };
    for (const id of assigned(m)) owner.set(id, current);
    current.items.push(m);
    current.last = i;
    groups.set(i, current);
  }
  linkRequests(
    owner,
    needs.filter((n) => !shown.has(n.needId)),
  );
  return groups;
}

function linkRequests(owner: Map<string, Group>, needs: NeedInfo[]) {
  const projects = new Set<string>();
  for (const n of needs) {
    const group = owner.get(n.chatId);
    if (!group || !n.projectId || projects.has(n.projectId)) continue;
    projects.add(n.projectId);
    group.requests.push(n);
  }
}

function repeated(m: Said, previous: Said | undefined) {
  const card = m.card;
  const prior = previous?.card;
  return (
    card?.kind === "projectReport" &&
    prior?.kind === "projectReport" &&
    !!card.answerId &&
    card.answerId === prior.answerId &&
    card.chatId === prior.chatId &&
    m.text === previous?.text
  );
}

export function foldedReports(items: Said[], review: Review, background: Set<string>) {
  const summaries = new Set(items.flatMap((m) => (m.card?.kind === "chiefReview" ? [m.card.answerId] : [])));
  const folded = new Set<string>();
  for (const [i, m] of items.entries()) {
    if (m.card?.kind !== "projectReport") continue;
    if (background.has(m.card.chatId)) folded.add(m.id);
    const id = m.card.answerId;
    if (id && (summaries.has(id) || review.reports.get(id)?.finished || repeated(m, items[i - 1])))
      folded.add(m.id);
  }
  return folded;
}

function Exchange({
  card,
  ions,
  text,
}: {
  card: Extract<IonCard, { kind: "verification" }>;
  ions: CardProps["ions"];
  text: string;
}) {
  const named = (id: string) =>
    id === "chief" ? "ion chief" : projectName(id, ions.find((i) => i.ionId === id)?.name);
  const upstream = named(card.upstreamId);
  const project = ions.find((i) => i.ionId === card.projectId) ?? card.projectId;
  const other = ions.find((i) => i.ionId === card.upstreamId) ?? card.upstreamId;
  return (
    <div>
      <div className="ion-exchange">
        <IonRoute from={card.request ? project : other} to={card.request ? other : project} />
        <span>
          {card.request ? `${named(card.projectId)} asked ${upstream}` : upstream}
          {card.upstreamId !== "chief" && " · via ion chief"}
        </span>
      </div>
      <Markdown text={text} htmlAsText />
    </div>
  );
}

function Route({ m, ...p }: Context & { m: Said }) {
  const card = m.card;
  if (card?.kind === "verification") return <Exchange card={card} ions={p.ions} text={m.text} />;
  if (card?.kind !== "threads" && card?.kind !== "projectReport") return null;
  const brief = card.kind === "threads" && m.text.startsWith("From ion: ");
  return (
    <>
      <Card
        {...p}
        card={card}
        verifying={p.review.active.has(m.id)}
        reported={p.review.reports.get(m.id)?.received}
      />
      {(brief || p.folded.has(m.id)) && (
        <Markdown text={brief ? m.text.slice("From ion: ".length) : m.text} htmlAsText />
      )}
    </>
  );
}

function isWorking(items: Said[], p: Context) {
  const threads = new Set(items.flatMap(assigned));
  return p.chats.some(
    (c) => threads.has(c.chatId) && (c.lastRunStatus === "running" || c.lastRunStatus === "queued"),
  );
}

export function IonHandoff({ items, guides, ...p }: Context & { items: Said[]; guides: ReactNode }) {
  const working = isWorking(items, p);
  const seconds = items.reduce((sum, m) => sum + (m.work?.ended ? workSeconds(m.work) : 0), 0);
  const heading = working ? (
    <span className="now">Working</span>
  ) : (
    <>
      <Wrench />
      <span>{doneLabel("Worked", seconds)}</span>
    </>
  );
  return (
    <WorkDisclosure heading={heading} beside={guides}>
      {items.map((m) => (
        <Fragment key={m.id}>
          {m.work?.ended && <WorkSteps steps={m.work.steps} />}
          <Route {...p} m={m} />
        </Fragment>
      ))}
    </WorkDisclosure>
  );
}
