import { EV, type IonCard, type IonEvent } from "@ion/schema";
import { blocked, thinking, toolFinished, toolStarted, type Work, workEnded } from "../chats/steps.js";
import type { Picked } from "../chats/Picks.js";
import { empty, type Timeline } from "../chats/timeline.js";

type Heard = { kind: "you"; text: string; picked?: Picked; ts: string; startsDay: boolean };

/** One thing an ion's chat shows: your message, a turn's work while it runs, or the ion's line with its card. */
export type IonItem =
  /** `picked`: what you picked with "/" and "@" (shown as chips). */
  | Heard
  /** A turn's thinking and tool calls (Plan 14) while it runs; once it replies, they go above its reply. */
  | { kind: "work"; work: Work }
  /**
   * `answered`: your answer to its suggestion card (keep or not), once you've given it; `muted`: no more like it;
   * `work`: what its turn did, when this is a turn's reply.
   */
  | {
      kind: "ion";
      id: string;
      text: string;
      notice?: true;
      questionTurn?: string;
      replyTurn?: string;
      card?: IonCard;
      answered?: boolean | "failed";
      muted?: true;
      undo?: UndoOutcome;
      work?: Work;
    };

type Answer = { keep: boolean; mute?: true; failed?: true };
export type UndoOutcome = "removed" | "changed";

/** Your message to an ion, with its picks when it had any. */
function heardOf(e: IonEvent, startsDay: boolean): Heard {
  const d = e.data as D;
  const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const picked = { skills: names(d.skills), mentions: names(d.mentions) };
  const any = picked.skills.length + picked.mentions.length > 0;
  return { kind: "you", ts: e.ts, startsDay, text: String(d.text ?? ""), ...(any ? { picked } : {}) };
}
type D = Record<string, unknown>;
const suggestionIdOf = (c: IonCard | undefined) => (c && "suggestionId" in c ? c.suggestionId : undefined);

/** A turn's session events (kept with the turn's id as their run), as a plain chat's work steps. */
const STEPS: Record<string, (t: Timeline, d: D, e: IonEvent) => Timeline> = {
  [EV.toolStarted]: toolStarted,
  [EV.thinkingDelta]: thinking,
  [EV.toolFinished]: (t, d) => toolFinished(t, d),
};

/** In order: your messages, a turn's work (by its id, where it started), the ion's lines (a reply: its turn's id). */
type Raw = Heard | { kind: "work"; runId: string } | { kind: "said"; e: IonEvent };

/** What the reducer remembers: the lines so far, the turns' work, and when you last spoke (a turn's start). */
type Acc = { raw: Raw[]; t: Timeline; heard: string | null };

/** A turn's work block, by its id, when it has one. */
const workAt = (t: Timeline, runId: string) => {
  const at = t.work[runId];
  const w = at !== undefined ? t.items[at] : undefined;
  return w?.kind === "work" ? { at: at!, w } : undefined;
};

/**
 * Every turn's work still running ends at `e` (your next message, another turn's line): an ion thinks one turn at
 * a time, so a turn ion stopped mid-way (a restart) never stays "Thinking".
 */
function endOpen(t: Timeline, e: IonEvent): Timeline {
  return Object.keys(t.work).reduce(
    (acc, runId) => (workAt(acc, runId)?.w.ended ? acc : workEnded(acc, { ...e, runId })),
    t,
  );
}

/** A turn's work ended by a later line, live again: a step of its own came after it. */
function reopened(t: Timeline, runId: string): Timeline {
  const found = workAt(t, runId);
  if (!found?.w.ended) return t;
  const { w } = found;
  const items = t.items.slice();
  items[found.at] = { kind: "work", runId: w.runId, started: w.started, steps: w.steps };
  return { ...t, items };
}

/** A tool call or thinking on a turn: its work counts from your message (else from its first step). */
function step(acc: Acc, e: IonEvent, reduce: (t: Timeline, d: D, e: IonEvent) => Timeline): Acc {
  const runId = e.runId ?? "";
  const fresh = acc.t.work[runId] === undefined;
  const started = fresh ? { ...acc.t.started, [runId]: acc.heard ?? e.ts } : acc.t.started;
  const raw: Raw[] = fresh ? [...acc.raw, { kind: "work", runId }] : acc.raw;
  return { ...acc, raw, t: reduce({ ...reopened(acc.t, runId), started }, e.data as D, e) };
}

/**
 * The ion's line; a turn's line (a reply carries its turn's id) ends that turn's work and any other still running.
 * A line with no turn ("From ion: …", a routine's) ends none: a turn may still be working.
 */
function said(acc: Acc, e: IonEvent): Acc {
  const raw: Raw[] = [...acc.raw, { kind: "said", e }];
  if (!e.runId) return { ...acc, raw };
  // Its own work ends at its reply even when your message meanwhile ended it early.
  return { ...acc, raw, t: workEnded(endOpen(acc.t, e), e), heard: null };
}

type IonCopy = { text?: string; card?: IonCard; notice?: true; questionTurn?: string; answers?: string };

function turnLinks(d: IonCopy, runId: string | null) {
  return {
    ...(d.questionTurn ? { questionTurn: d.questionTurn } : {}),
    ...(d.answers && runId ? { replyTurn: runId } : {}),
  };
}

/** The ion's line, with your answer to its suggestion card if you gave one, and its turn's work if it's a reply. */
function line(
  e: IonEvent,
  answers: Map<string, Answer>,
  outcomes: Map<string, UndoOutcome>,
  work: Work | undefined,
): IonItem {
  const d = e.data as {
    text?: string;
    card?: IonCard;
    notice?: true;
    questionTurn?: string;
    answers?: string;
  };
  const id = suggestionIdOf(d.card);
  const a = id ? answers.get(id) : undefined;
  const undo = d.card?.kind === "routineSaved" ? outcomes.get(d.card.undoId) : undefined;
  return {
    kind: "ion",
    id: e.id,
    text: d.text ?? "",
    ...(d.notice ? { notice: true as const } : {}),
    ...turnLinks(d, e.runId),
    ...(d.card ? { card: d.card } : {}),
    ...(a ? { answered: a.failed ? ("failed" as const) : a.keep } : {}),
    ...(a?.mute ? { muted: true as const } : {}),
    ...(undo ? { undo } : {}),
    ...(work ? { work } : {}),
  };
}

/** An ion's chat (its events on "ion:<ionId>") as what it shows, in order. Pure. */
export function ionTimeline(events: IonEvent[]): IonItem[] {
  const answers = new Map(
    events
      .filter((e) => e.type === EV.suggestionAnswered)
      .map((e) => [(e.data as { suggestionId: string }).suggestionId, e.data as Answer]),
  );
  const outcomes = new Map(
    events
      .filter((e) => e.type === EV.routineUndone)
      .map((e) => {
        const { undoId, changed } = e.data as { undoId: string; changed?: true };
        return [undoId, changed ? "changed" : "removed"] as const;
      }),
  );
  let previousDay: string | undefined;
  let acc: Acc = { raw: [], t: empty(), heard: null };
  for (const e of events) {
    const reduce = e.runId ? STEPS[e.type] : undefined;
    if (e.type === EV.ionHeard) {
      const day = new Date(e.ts).toDateString();
      acc = {
        raw: [...acc.raw, heardOf(e, day !== previousDay)],
        t: endOpen(acc.t, e),
        heard: e.ts,
      };
      previousDay = day;
    } else if (reduce) acc = step(acc, e, reduce);
    else if (e.runId && e.type === EV.approvalResolved && (e.data as D).decision === "deny")
      acc = step(acc, e, blocked);
    else if (e.type === EV.ionSaid) acc = said(acc, e);
    else if (e.type === EV.ionTurnEnded) acc.t = workEnded(acc.t, e);
  }
  const workOf = (runId: string | null) => (runId ? workAt(acc.t, runId)?.w : undefined);
  const replied = new Set(acc.raw.flatMap((r) => (r.kind === "said" && r.e.runId ? [r.e.runId] : [])));
  return acc.raw.flatMap((r): IonItem[] => {
    if (r.kind === "you") return [r];
    if (r.kind === "said") return [line(r.e, answers, outcomes, workOf(r.e.runId))];
    const w = replied.has(r.runId) ? undefined : workOf(r.runId);
    return w ? [{ kind: "work", work: w }] : [];
  });
}

/** The last thread an ion's chat shows. */
export function latestThread(items: IonItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    const c = it?.kind === "ion" ? it.card : undefined;
    if (c?.kind === "threads") return c.threads.at(-1)?.chatId ?? null;
  }
  return null;
}
