import { CircleCheck, CircleHelp, CircleX, Square, Spinner, type LucideIcon } from "@ion/design-system";
import type { HarnessInfo } from "@ion/schema";
import { memo, useEffect, useRef, useState } from "react";
import { Markdown } from "./Message.js";
import { WorkBlock } from "./Work.js";
import { type SubagentRun, subagentWork } from "./subagent-runs.js";
import "./subagents.css";

export type SubagentFocus = { id: string };

const COLORS = [
  "#885cf5",
  "#3c82f6",
  "#54b9a6",
  "#eca164",
  "#ec718d",
  "#baac67",
  "#75a4f6",
  "#9ac66c",
  "#cc8ada",
];
const SHAPES = [
  [0, 2, 4, 6, 8, 10, 10, 12, 12, 12, 12, 10, 10, 6],
  [0, 0, 8, 10, 12, 12, 12, 12, 12, 12, 12, 12, 10, 8],
  [0, 0, 6, 8, 8, 10, 12, 12, 12, 12, 10, 8, 8, 6],
  [0, 4, 8, 12, 14, 14, 14, 14, 12, 12, 10, 8, 6, 0],
  [0, 2, 2, 6, 10, 12, 12, 12, 12, 12, 10, 10, 8, 4],
  [0, 0, 4, 10, 10, 12, 14, 14, 14, 14, 12, 10, 6, 2],
  [0, 8, 8, 8, 10, 10, 12, 12, 12, 10, 10, 8, 6, 4],
  [0, 4, 6, 6, 8, 10, 12, 14, 14, 14, 14, 12, 10, 8],
] as const;

type Activity =
  | Exclude<SubagentRun["status"], "running">
  | NonNullable<SubagentRun["activity"]>
  | "starting"
  | "running";
function activityOf(w: SubagentRun): Activity {
  if (w.status !== "running") return w.status;
  return w.activity ?? (w.native ? "running" : "starting");
}

/** Use every shape before rotating colors, with the same appearance everywhere a run is shown. */
const WorkerFace = memo(function WorkerFace({ avatar, activity }: { avatar: number; activity: Activity }) {
  const shape = avatar % SHAPES.length;
  const color = COLORS[(shape + Math.floor(avatar / SHAPES.length)) % COLORS.length]!;
  const face = useRef<SVGSVGElement>(null);
  const previous = useRef(activity);
  useEffect(() => {
    if (activity === "done" && previous.current !== "done") face.current?.setAttribute("data-celebrate", "");
    previous.current = activity;
  }, [activity]);
  return (
    <svg
      ref={face}
      className="worker-face"
      data-activity={activity}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {SHAPES[shape]!.map(
        (w, y) => w > 0 && <rect key={y} x={8 - w / 2} y={y} width={w} height={1} fill={color} />,
      )}
      <path d="M5 6h2v4H5zm4 0h2v4H9z" fill="var(--bg)" />
    </svg>
  );
});

const STATUS: Record<Activity, { label: string; icon: LucideIcon | null }> = {
  starting: { label: "Starting", icon: null },
  running: { label: "Running", icon: null },
  thinking: { label: "Thinking", icon: null },
  working: { label: "Working", icon: null },
  replying: { label: "Replying", icon: null },
  done: { label: "Done", icon: CircleCheck },
  failed: { label: "Failed", icon: CircleX },
  interrupted: { label: "Stopped", icon: Square },
  unknown: { label: "Unknown", icon: CircleHelp },
};

export function SubagentAvatars(p: {
  workers: readonly SubagentRun[];
  label: string;
  onOpen: (id: string) => void;
  selected?: string | undefined;
  focus?: SubagentFocus | null | undefined;
}) {
  const focused = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!p.focus) return;
    focused.current?.focus({ preventScroll: true });
    focused.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [p.focus]);
  return (
    <div className="worker-avatars" role="group" aria-label={p.label}>
      {p.workers.map((w) => (
        <button
          key={w.id}
          ref={p.focus?.id === w.id ? focused : undefined}
          className="worker-avatar"
          type="button"
          title={`${w.name} — ${w.task}`}
          aria-label={`Open ${w.name}, ${STATUS[activityOf(w)].label}`}
          aria-pressed={p.selected === undefined ? undefined : p.selected === w.id}
          onClick={() => p.onOpen(w.id)}
        >
          <WorkerFace avatar={w.avatar} activity={activityOf(w)} />
        </button>
      ))}
    </div>
  );
}

function Elapsed({ started, ended }: { started: string; ended?: string | undefined }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (ended) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ended]);
  const seconds = Math.max(0, Math.floor(((ended ? Date.parse(ended) : now) - Date.parse(started)) / 1000));
  if (!seconds) return "Under 1s";
  if (seconds < 60) return `${seconds}s`;
  const minutes = `${Math.floor(seconds / 60)}m`;
  const rest = seconds % 60;
  return rest ? `${minutes} ${String(rest).padStart(2, "0")}s` : minutes;
}

function WorkerDetails({ worker: w }: { worker: SubagentRun }) {
  const transcript = w.transcript ?? [];
  const last = transcript.at(-1);
  const firstWork = transcript.find((entry) => entry.phase !== "reply");
  const work = subagentWork(w);
  const liveLabel = w.activity === "replying" ? "Replying" : undefined;
  const finalReply = last?.phase === "reply" && last.text === w.findings ? undefined : w.findings;
  return (
    <div className="worker-conversation" role="region" aria-label="Subagent conversation">
      <div className="worker-message worker-task">
        <b>Task</b>
        <p>{w.task}</p>
      </div>
      {transcript.map((entry, i) => {
        if (entry.phase !== "reply")
          return entry === firstWork ? <WorkBlock w={work} liveLabel={liveLabel} key={i} /> : null;
        return (
          <div className="worker-message" key={i}>
            <Markdown text={entry.text} htmlAsText noImages />
          </div>
        );
      })}
      {w.transcriptCapped && <small>Some activity was omitted</small>}
      {finalReply && (
        <div className="worker-message">
          <Markdown text={finalReply} htmlAsText noImages />
        </div>
      )}
      {w.reason && <p className="worker-meta">{w.reason}</p>}
      <small>
        {w.status === "unknown" && "Observed for "}
        <Elapsed started={w.started} ended={w.ended} />
      </small>
    </div>
  );
}

function WorkerResult({ worker: w, agent }: { worker: SubagentRun; agent: HarnessInfo | undefined }) {
  const state = STATUS[activityOf(w)];
  const modelId = w.model ?? w.requestedModel;
  const model = agent?.models.find((m) => m.id === modelId)?.label ?? modelId;
  const modelLabel = model && !w.model ? `Requested ${model}` : (model ?? "Model not reported");
  return (
    <section className="worker-result" aria-label="Subagent details">
      <div className="worker-summary">
        <span>
          <b>{w.name}</b>
          <span className="worker-meta">
            {agent?.label ?? w.harness} · {modelLabel}
          </span>
        </span>
        <span className={`worker-state worker-${w.status}`}>
          <span aria-hidden="true">{state.icon ? <state.icon /> : <Spinner />}</span>
          {state.label}
        </span>
      </div>
      <WorkerDetails key={w.id} worker={w} />
    </section>
  );
}

export type SubagentPanel = {
  workers: readonly SubagentRun[];
  harnesses: readonly HarnessInfo[];
  focus?: SubagentFocus | null | undefined;
};

export function Subagents({ workers, harnesses, focus }: SubagentPanel) {
  const [selected, setSelected] = useState(focus?.id);
  useEffect(() => {
    if (focus) setSelected(focus.id);
  }, [focus]);
  const worker = workers.find((w) => w.id === selected) ?? workers[0];
  return (
    <div className="worker-list" role="tabpanel" aria-label="Subagents">
      <div className="worker-head">
        <h3>Subagents</h3>
        {worker && (
          <SubagentAvatars
            workers={workers}
            label="Choose subagent"
            selected={worker.id}
            onOpen={setSelected}
            focus={focus}
          />
        )}
      </div>
      {worker ? (
        <WorkerResult worker={worker} agent={harnesses.find((a) => a.id === worker.harness)} />
      ) : (
        <div className="worker-meta">No subagents</div>
      )}
    </div>
  );
}
