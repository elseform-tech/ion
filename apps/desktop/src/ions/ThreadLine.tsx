import type { IonClient } from "@ion/client/browser";
import { type BotState, ChevronRight, CircleAlert, Maximize2, X } from "@ion/design-system";
import type { ChatInfo, IonInfo } from "@ion/schema";
import { ChatView, useTimeline } from "../chats/ChatView.js";
import { useEstimate } from "../chats/estimate.js";
import { QuestionBar } from "../chats/QuestionBar.js";
import { Resizer } from "../chats/Resizer.js";
import type { Item, Timeline } from "../chats/timeline.js";
import { Markdown } from "../chats/Message.js";
import { useState } from "react";
import { IonAvatar, IonRoute } from "./IonAvatar.js";
import { projectName } from "../projectName.js";

type Question = Extract<Item, { kind: "question" }>;

const openQuestion = (t: Timeline) =>
  t.items.findLast((i): i is Question => i.kind === "question" && !i.resolved);
/** Keep live tool details in the worker chat, with a single status on the delegation card. */
function threadStatus(t: Timeline, c?: ChatInfo): { say: string; state: BotState; failed?: true } {
  if (openQuestion(t)) return { say: "Needs you", state: "waiting" };
  const waiting = t.waiting ?? c?.waiting;
  if (waiting) return { say: waiting, state: "waiting" };
  if (t.running) {
    return t.started[t.running] ? { say: "Working", state: "working" } : { say: "Queued", state: "idle" };
  }
  const status = t.items.findLast((i) => i.kind === "end")?.status ?? c?.lastRunStatus;
  if (!status || status === "queued") return { say: "Queued", state: "idle" };
  if (status === "running") return { say: "Working", state: "working" };
  if (status === "done") return { say: "Done", state: "done" };
  if (status === "failed") return { say: "Failed", state: "idle", failed: true };
  return { say: "Stopped", state: "idle" };
}

type LineProps = {
  client: IonClient;
  chatId: string;
  projectId: string;
  chat?: ChatInfo;
  ion?: IonInfo;
  target?: IonInfo;
  evidence?: boolean;
  verifying?: boolean | undefined;
  reported?: boolean | undefined;
  /** Its thread is open beside the chat. */
  on: boolean;
  onOpen: () => void;
};

function ThreadRoute(p: LineProps) {
  const project = p.ion ?? p.projectId;
  const chief = p.target?.ionId === "chief" ? p.target : null;
  const sender = chief ?? project;
  const recipient = chief ? project : null;
  return <IonRoute from={p.evidence ? recipient : sender} to={p.evidence ? sender : recipient} />;
}

/**
 * An assignment or return path. Open the worker beside the conversation.
 */
export function ThreadLine(p: LineProps) {
  const t = useTimeline(p.client, p.chatId);
  const worker = threadStatus(t, p.chat);
  const s = reportStatus(worker, p);
  // What such a task usually takes: asked on the first hover, and only while the thread is at work.
  const [hovered, setHovered] = useState(false);
  const atWork = s.state === "working" || s.state === "waiting";
  const estimate = useEstimate(p.client, hovered && atWork ? { chatId: p.chatId } : null);
  return (
    <button
      className={`tl${p.on ? " on" : ""}`}
      type="button"
      aria-pressed={p.on}
      onClick={p.onOpen}
      onMouseEnter={() => setHovered(true)}
      // Why Pick by usage put the thread on its agent (the user, 2026-11-22) and what such a task usually takes, on
      // hover.
      title={
        [t.routed, atWork ? estimate : null].filter(Boolean).join("\n") ||
        (p.evidence ? "Worker evidence" : undefined)
      }
    >
      <ThreadRoute {...p} />
      <span className="tl-label">
        <b>{projectName(p.projectId, p.evidence ? p.ion?.name : undefined)}</b>
        {p.evidence ? (
          <span className="tt worker-link" title="Worker evidence">
            Worker evidence
          </span>
        ) : (
          <ThreadStatus status={s} />
        )}
      </span>
      <ChevronRight />
    </button>
  );
}

function reportStatus(
  worker: ReturnType<typeof threadStatus>,
  p: LineProps,
): ReturnType<typeof threadStatus> {
  if (p.reported) return { state: "done", say: "Reported" };
  if (p.verifying && (worker.state === "done" || worker.failed || worker.say === "Stopped"))
    return { state: "working", say: "Verifying" };
  return worker;
}

function ThreadStatus({ status }: { status: ReturnType<typeof threadStatus> }) {
  return (
    <span className={`tt ${status.failed ? "failed" : status.state}`}>
      {status.failed && <CircleAlert />}
      {status.say}
    </span>
  );
}

/** The threads an ion started, one line each. */
export function ThreadLines(p: {
  client: IonClient;
  threads: { chatId: string; projectId: string }[];
  evidence?: boolean;
  verifying?: boolean | undefined;
  reported?: ReadonlySet<string> | undefined;
  chats: ChatInfo[];
  ions: IonInfo[];
  ion: IonInfo;
  peek: string | null;
  onPeek: (chatId: string) => void;
}) {
  return (
    <div
      className="tls"
      role="group"
      aria-label={p.evidence ? "Project report source" : "Delegated projects"}
    >
      {p.threads.map((t) => (
        <ThreadLine
          key={t.chatId}
          client={p.client}
          chatId={t.chatId}
          projectId={t.projectId}
          target={p.ion}
          evidence={p.evidence}
          verifying={p.verifying}
          reported={p.reported?.has(t.chatId)}
          chat={p.chats.find((c) => c.chatId === t.chatId)}
          ion={p.ions.find((i) => i.ionId === t.projectId)}
          on={p.peek === t.chatId}
          onOpen={() => p.onPeek(t.chatId)}
        />
      ))}
    </div>
  );
}

/** A thread open beside its ion's chat, like the chat's side panel: what it did, and its question if it asks one. */
export function ThreadPeek(p: {
  client: IonClient;
  chat: ChatInfo;
  ion?: IonInfo;
  onClose: () => void;
  onOpenChat: (chatId: string) => void;
}) {
  const t = useTimeline(p.client, p.chat.chatId);
  const q = openQuestion(t);
  const brief = p.chat.by === "ion" ? t.items.find((item) => item.kind === "you" && !item.gone) : undefined;
  const timeline = brief ? { ...t, items: t.items.filter((item) => item !== brief) } : t;
  return (
    <aside className="tpeek" aria-label={p.chat.title}>
      <Resizer name="--peek-w" label="Panel width" initial={420} min={320} max={760} edge="left" />
      <header className="head">
        {p.ion && <IonAvatar ion={p.ion} state={threadStatus(t, p.chat).state} />}
        <span className="title">{p.chat.title}</span>
        <span className="muted">{p.chat.projectId && projectName(p.chat.projectId)}</span>
        <span className="sp" />
        <button
          className="ib"
          type="button"
          aria-label="Open in Chats"
          title="Open in Chats"
          onClick={() => p.onOpenChat(p.chat.chatId)}
        >
          <Maximize2 />
        </button>
        <button className="ib" type="button" aria-label="Close" title="Close" onClick={p.onClose}>
          <X />
        </button>
      </header>
      {brief?.kind === "you" && (
        <details className="worker-brief" open>
          <summary>Worker brief</summary>
          <Markdown text={brief.text} htmlAsText />
        </details>
      )}
      <ChatView key={p.chat.chatId} timeline={timeline} followLayout />
      {q && (
        <div className="foot">
          <div className="fcol">
            <QuestionBar key={q.needId} client={p.client} question={q} />
          </div>
        </div>
      )}
    </aside>
  );
}
