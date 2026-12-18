import { PickedText } from "./PickChips.js";
import type { IonClient } from "@ion/client/browser";
import { Blocks, ChevronRight, CircleAlert, Info, RotateCw, ShieldX, Square } from "@ion/design-system";
import type { IonEvent } from "@ion/schema";
import {
  type CSSProperties,
  memo,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { Answered, isLinked, Linked, Quiet, Reply } from "./Asked.js";
import { Markdown } from "./Message.js";
import { empty, type FileChange, type Item, reduce, type Timeline } from "./timeline.js";
import { WorkBlock } from "./Work.js";
import { SubagentAvatars } from "./Subagents.js";
import type { SubagentRun } from "./subagent-runs.js";

const step = (t: Timeline, a: IonEvent | IonEvent[] | "reset"): Timeline => {
  if (a === "reset") return empty();
  return Array.isArray(a) ? a.reduce(reduce, empty()) : reduce(t, a);
};

/** A chat's timeline, live: its backlog first, then each new event, from the daemon. */
export function useTimeline(client: IonClient, chatId: string): Timeline & { loadOlder?: () => void } {
  const [full, setFull] = useState<string>();
  const [older, setOlder] = useState(false);
  const [t, dispatch] = useReducer(step, undefined, empty);
  useEffect(() => {
    dispatch("reset");
    setOlder(false);
    let stop: (() => void) | undefined;
    let gone = false;
    // Only this chat's events, and none once it's closed (a late backlog from the old chat is dropped).
    void client
      .subscribe(
        full === chatId ? { chatId } : { chatId, recent: 500 },
        (e) => {
          if (!gone && e.chatId === chatId) dispatch(e);
        },
        (events, more) => {
          if (!gone) {
            dispatch(events.filter((e) => e.chatId === chatId));
            setOlder(more);
          }
        },
      )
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
  }, [client, chatId, full]);
  return older ? { ...t, loadOlder: () => setFull(chatId) } : t;
}

/** "Retrying in 3s", counting down; nothing once the retry has started. */
function Retry({ until, done }: { until: string; done: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (done) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [done]);
  if (done) return null;
  const left = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  return (
    <div className="quiet">
      <RotateCw />
      Retrying in {left}s
    </div>
  );
}

/** How a run that didn't finish shows: a failed one says why (its last error) when it knows. */
function stopLine(item: Extract<Item, { kind: "end" }>): ReactNode {
  if (item.status === "failed") return <Quiet text={item.reason ?? "Failed"} icon={CircleAlert} />;
  if (item.status === "interrupted" || item.status === "capped")
    return <Quiet text="Stopped" icon={Square} />;
  return null;
}

/** Your message; your answer to a question is your reply where you sent it, and one shown elsewhere is nothing. */
function yours(item: Extract<Item, { kind: "you" }>): ReactNode {
  if (item.answers) return <Reply text={item.text} always={item.always} />;
  if (item.gone) return null;
  return (
    <div className="u">
      <PickedText text={item.text} picked={item.picked} />
    </div>
  );
}

type OpenLinks = {
  onFile?: ((path: string) => void) | undefined;
  onSubagent?: ((id: string) => void) | undefined;
};

function Denial({ text }: { text: string }) {
  const end = text.indexOf(": ");
  return (
    <details className="denial">
      <summary className="wh">
        <ChevronRight className="cv" aria-hidden="true" />
        <ShieldX aria-hidden="true" />
        {end === -1 ? "Denied by ion" : text.slice(0, end)}
      </summary>
      <div className="denial-detail">{end === -1 ? text : text.slice(end + 2)}</div>
    </details>
  );
}

function noticeIcon(plugin: unknown) {
  return plugin ? Blocks : Info;
}
function show(item: Exclude<Item, { kind: "subagent" | "work" }>, onFile: OpenLinks["onFile"]): ReactNode {
  if (isLinked(item)) return <Linked item={item} />;
  switch (item.kind) {
    case "you":
      return yours(item);
    case "agent":
      return (
        <div className="a">
          <Markdown text={item.text} />
        </div>
      );
    case "ion":
      return item.tone === "deny" ? (
        <Denial text={item.text} />
      ) : (
        <Quiet text={item.text} icon={noticeIcon(item.plugin)} />
      );
    case "question":
      // Open ones are in the box above the message box; once closed, each shows here, where it was asked.
      return item.resolved ? <Answered q={item} /> : null;
    case "end":
      return (
        <>
          {item.files && <Files files={item.files} onFile={onFile} />}
          {stopLine(item)}
        </>
      );
    case "retry":
      return <Retry until={item.until} done={item.done} />;
    case "error":
      return item.gone ? null : <Quiet text={item.text} icon={CircleAlert} />;
  }
}

/** What the chat says while a run starts: a playful word every 3 s, shimmering, stronger as the wait grows. */
const WORDS = ["Thinking", "Cooking", "Brewing", "Pondering", "Tinkering", "Noodling"];
const WORD_MS = 3000;
const FULL_MS = 20_000;

export function Starting() {
  const [from] = useState(() => Date.now());
  const [now, setNow] = useState(from);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const waited = now - from;
  const strength = Math.min(1, 0.2 + (0.8 * waited) / FULL_MS);
  return (
    <div className="quiet pending now" style={{ "--strength": strength.toFixed(2) } as CSSProperties}>
      {WORDS[Math.floor(waited / WORD_MS) % WORDS.length]}
    </div>
  );
}

/** "+3" and "−1", each only when not zero. */
const Counts = ({ added, removed }: { added: number; removed: number }) => (
  <>
    {added > 0 && <span className="plus">+{added}</span>}
    {removed > 0 && <span className="minus">−{removed}</span>}
  </>
);

/**
 * A run's changed files, in their own box: the count and totals, then one row per file (its name, its folder,
 * its counts). The list scrolls past a dozen rows; a file opens the side panel at it.
 */
function Files({ files, onFile }: { files: FileChange[]; onFile?: (path: string) => void }) {
  const sum = (k: "added" | "removed") => files.reduce((n, f) => n + f[k], 0);
  return (
    <div className="files">
      <div className="fsum">
        <span className="fct">
          {files.length} {files.length === 1 ? "file" : "files"} changed
        </span>
        <Counts added={sum("added")} removed={sum("removed")} />
      </div>
      <div className="flist">
        {files.map((f) => {
          const cut = f.path.lastIndexOf("/");
          return (
            <button type="button" key={f.path} title={f.path} onClick={() => onFile?.(f.path)}>
              <span className="fn">{f.path.slice(cut + 1)}</span>
              {cut > 0 && <span className="fd">{f.path.slice(0, cut)}</span>}
              <span className="fc">
                <Counts added={f.added} removed={f.removed} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** One item. Unchanged items keep their identity, so a new event re-renders only what changed. */
const Row = memo(function Row({
  item,
  onFile,
  onSubagent,
}: { item: Exclude<Item, { kind: "subagent" }> } & OpenLinks) {
  if (item.kind === "work") return <WorkBlock w={item} foldSubagents={Boolean(onSubagent)} />;
  return <>{show(item, onFile)}</>;
});

function subagentGroup(timeline: Timeline, start: number): SubagentRun[] {
  const workers: SubagentRun[] = [];
  for (let i = start; i < timeline.items.length; i++) {
    const item = timeline.items[i];
    if (item?.kind !== "subagent") break;
    const run = timeline.subagents[item.id];
    if (run) workers.push(run);
  }
  return workers;
}

/** Keeps the newest at the bottom in view, unless you've scrolled up to read. */
export function useFollow(count: number | null) {
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const followLatest = () => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    };
    followLatest();
    // The preview also changes height as its brief opens or a work block grows.
    if (count !== null || typeof ResizeObserver === "undefined" || !el.firstElementChild) return;
    const observer = new ResizeObserver(followLatest);
    observer.observe(el);
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [count]);
  const onScroll = () => {
    const el = ref.current;
    if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };
  return { ref, onScroll };
}

/** The conversation, as the lab's `.msgs > .col`: your messages, the agent's work and replies, quiet notes. */
/** `onFile`: a changed file was picked (open the panel at it). */
export function ChatView({
  timeline,
  onFile,
  onSubagent,
  followLayout = false,
}: { timeline: Timeline & { loadOlder?: () => void }; followLayout?: boolean } & OpenLinks) {
  const last = timeline.items.at(-1);
  // Follow new items, and a streaming message as it grows.
  const count = timeline.items.length * 1e6 + (last?.kind === "agent" ? last.text.length : 0);
  const follow = useFollow(followLayout ? null : count);
  return (
    <div className="msgs" role="log" aria-live="polite" ref={follow.ref} onScroll={follow.onScroll}>
      <div className="col">
        {timeline.loadOlder && (
          <button
            type="button"
            className="ib"
            title="Load older messages"
            aria-label="Load older messages"
            onClick={timeline.loadOlder}
          >
            <RotateCw />
          </button>
        )}
        {timeline.items.map((item, i) => {
          if (item.kind !== "subagent")
            return <Row key={i} item={item} onFile={onFile} onSubagent={onSubagent} />;
          if (!onSubagent || timeline.items[i - 1]?.kind === "subagent") return null;
          return (
            <div className="worker-strip" key={item.id}>
              <span aria-hidden="true">Subagents</span>
              <SubagentAvatars
                workers={subagentGroup(timeline, i)}
                label="Subagents in this run"
                onOpen={onSubagent}
              />
            </div>
          );
        })}
        {timeline.running &&
          last?.kind === "you" &&
          // A chat ion started, waiting for one of ion's slots, says so (the user, 2026-11-22).
          (timeline.waiting ? <div className="quiet pending">{timeline.waiting}</div> : <Starting />)}
      </div>
    </div>
  );
}
