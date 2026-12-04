import {
  ArrowUpRight,
  ChevronDown,
  CircleCheck,
  CircleHelp,
  CircleX,
  Square,
  Spinner,
  type LucideIcon,
} from "@ion/design-system";
import type { HarnessInfo } from "@ion/schema";
import { useEffect, useRef, useState } from "react";
import type { SubagentRun } from "./subagent-runs.js";
import "./subagents.css";

export type SubagentFocus = { id: string };

const FACES = [
  { color: "#885cf5", rows: [0, 2, 4, 6, 8, 10, 10, 12, 12, 12, 12, 10, 10, 6] },
  { color: "#3c82f6", rows: [0, 0, 8, 10, 12, 12, 12, 12, 12, 12, 12, 12, 10, 8] },
  { color: "#54b9a6", rows: [0, 0, 6, 8, 8, 10, 12, 12, 12, 12, 10, 8, 8, 6] },
] as const;

/** The Lab's 16 × 16 worker faces, stable for a named worker and independent of its status. */
function WorkerFace({ name }: { name: string }) {
  const seed = [...name].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 0);
  const { color, rows } = FACES[((seed ^ (seed >>> 16)) >>> 0) % FACES.length]!;
  return (
    <svg className="worker-face" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      {rows.map((w, y) => w > 0 && <rect key={y} x={8 - w / 2} y={y} width={w} height={1} fill={color} />)}
      <path d="M5 6h2v4H5zm4 0h2v4H9z" fill="var(--bg)" />
    </svg>
  );
}

export function SubagentLink({
  id,
  name,
  task,
  onOpen,
}: {
  id: string;
  name: string;
  task: string;
  onOpen: (id: string) => void;
}) {
  return (
    <button className="worker-link" type="button" title={task} onClick={() => onOpen(id)}>
      <WorkerFace name={name} />
      <span>Open {name}</span>
      <ArrowUpRight aria-hidden="true" />
    </button>
  );
}

const STATUS: Record<SubagentRun["status"], { label: string; icon: LucideIcon | null }> = {
  running: { label: "Running", icon: null },
  done: { label: "Done", icon: CircleCheck },
  failed: { label: "Failed", icon: CircleX },
  interrupted: { label: "Stopped", icon: Square },
  unknown: { label: "Unknown", icon: CircleHelp },
};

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
  return (
    <dl className="worker-info">
      <dt>Task</dt>
      <dd>{w.task}</dd>
      {w.findings && (
        <>
          <dt>Findings</dt>
          <dd>{w.findings}</dd>
        </>
      )}
      {w.reason && (
        <>
          <dt>Reason</dt>
          <dd>{w.reason}</dd>
        </>
      )}
      <dt>{w.status === "unknown" ? "Observed for" : "Elapsed"}</dt>
      <dd>
        <Elapsed started={w.started} ended={w.ended} />
      </dd>
    </dl>
  );
}

function WorkerRow(p: {
  worker: SubagentRun;
  agent: HarnessInfo | undefined;
  focus?: SubagentFocus | undefined;
}) {
  const { worker: w, agent, focus } = p;
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focus || focus.id !== w.id || !details.current) return;
    const section = details.current.parentElement;
    for (const other of section?.querySelectorAll<HTMLDetailsElement>("details[open]") ?? [])
      if (other !== details.current) other.open = false;
    details.current.open = true;
    summary.current?.focus({ preventScroll: true });
    summary.current?.scrollIntoView?.({ block: "nearest" });
  }, [focus, w.id]);
  const state = STATUS[w.status];
  const model = w.model
    ? (agent?.models.find((m) => m.id === w.model)?.label ?? w.model)
    : "Model not reported";
  return (
    <details ref={details} className="worker-row" name="chat-subagents">
      <summary ref={summary}>
        <WorkerFace name={w.name} />
        <span>
          <b>{w.name}</b>
          <span className="worker-meta">
            {agent?.label ?? w.harness} · {model}
          </span>
        </span>
        <span className={`worker-state worker-${w.status}`}>
          {state.icon ? <state.icon aria-hidden="true" /> : <Spinner />}
          {state.label}
          <ChevronDown aria-hidden="true" />
        </span>
      </summary>
      <WorkerDetails worker={w} />
    </details>
  );
}

export type SubagentPanel = {
  workers: readonly SubagentRun[];
  harnesses: readonly HarnessInfo[];
  focus?: SubagentFocus | null | undefined;
};

export function Subagents({ workers, harnesses, focus }: SubagentPanel) {
  const running = workers.filter((w) => w.status === "running").length;
  return (
    <div className="worker-list" role="tabpanel" aria-label="Subagents">
      <div className="worker-head">
        <h3>Subagents</h3>
        {running > 0 && <small>{running} running</small>}
      </div>
      {workers.length === 0 && <div className="worker-meta">No subagents</div>}
      {workers.map((w) => (
        <WorkerRow
          key={w.id}
          worker={w}
          agent={harnesses.find((a) => a.id === w.harness)}
          focus={focus ?? undefined}
        />
      ))}
    </div>
  );
}
