import {
  Brain,
  ChevronRight,
  CircleAlert,
  FilePen,
  FileText,
  Globe,
  type LucideIcon,
  Plug,
  Search,
  Sparkles,
  SquareTerminal,
  Wrench,
} from "@ion/design-system";
import { stripControl } from "@ion/schema";
import { memo, type ReactNode, useEffect, useState } from "react";
import { type Step, type ToolStep, type Work, workSeconds } from "./steps.js";

/** "2m 04s", "45s". */
function duration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

/** "Worked for 2m 04s"; under a second, just "Worked". */
export const doneLabel = (verb: string, secs: number) => (secs < 1 ? verb : `${verb} for ${duration(secs)}`);

/** The lab's icon for each kind of tool. */
const ICONS: Record<string, LucideIcon> = {
  read: FileText,
  edit: FilePen,
  command: SquareTerminal,
  search: Search,
  web: Globe,
  mcp: Plug,
};

/** ion's own tools (its MCP server's), in words. */
const ION_TOOLS: Record<string, string> = {
  projects: "Projects",
  search_chats: "Search chats",
  chat_history: "Chat history",
  open_needs: "Open questions",
  memory_list: "Memory",
  memory_index: "Memory",
  memory_search: "Search memory",
  memory_read: "Read memory",
  memory_write: "Remember",
  memory_forget: "Forget",
  decisions: "Decisions",
  set_profile: "Suggest profile",
  start_thread: "Start chat",
  ask: "Ask",
  report_outcome: "Report outcome",
  tools: "Your tools",
  subagent: "Subagent",
};

/** What one of ion's tools read, on hover, where its name alone says little (Plan 21 Task 4). */
const ION_TOOL_HOVER: Record<string, string> = {
  decisions: "Your past answers to agents, and what came of them",
};

/** A step's hover: what one of ion's tools read, else nothing. */
const stepHover = (raw: string): string | undefined => {
  const ion = ionTool(stripControl(raw));
  return ion ? ION_TOOL_HOVER[ion] : undefined;
};

/** Each agent's own way to start a subagent (Plan 27): Grok's, Claude Code's, opencode's. */
const SUBAGENT_TOOLS: Record<string, true> = { spawn_subagent: true, Task: true, Agent: true, task: true };

/** Each agent's web tools (Claude Code, Grok and Codex, opencode), in words. */
const WEB_TOOLS: Record<string, string> = {
  WebSearch: "Search the web",
  web_search: "Search the web",
  websearch: "Search the web",
  WebFetch: "Read a page",
  web_fetch: "Read a page",
  webfetch: "Read a page",
};

/**
 * A step's name as shown: without its MCP server's prefix (`mcp__<server>__`, or ACP's `ion__` for ion's own), and
 * ion's own tools in words.
 */
/**
 * One of ion's own tools: `mcp__ion__<tool>` or ACP's `ion__<tool>`; its tool's name, else null. Not opencode's
 * `ion_<tool>`: a step carries no server, and an opencode plugin's tool may be named that (commit review, 2026-11-30),
 * so it keeps its name until steps say their server.
 */
function ionTool(name: string): string | null {
  return /^(?:mcp__ion__|ion__)(.+)$/.exec(name)?.[1] ?? null;
}

export function stepName(raw: string): string {
  const name = stripControl(raw);
  const ion = ionTool(name);
  if (ion) return ION_TOOLS[ion] ?? ion;
  if (Object.hasOwn(WEB_TOOLS, name)) return WEB_TOOLS[name]!;
  if (Object.hasOwn(SUBAGENT_TOOLS, name)) return "Subagent";
  return name.replace(/^mcp__.+?__(?=[^_])/, "").trim() || "Tool";
}

/** A bare server name cannot distinguish an agent's own connection from Ion's. */
function appProvider(s: ToolStep): string | undefined {
  if (s.toolKind !== "mcp") return;
  const app = /^mcp__codex_apps__([a-z0-9_-]+?)(?:__|\.).+/.exec(s.name)?.[1];
  if (!app) return;
  return app === "github" ? "GitHub via Codex" : "Via Codex";
}

/** A step's name and summary as shown. The name alone is mapped to words: the summary is free text. */
function stepText(s: ToolStep): { name: string; summary: string } {
  const github = /^(?:mcp__github__|github__?)(search_repositories|get_me)$/.exec(s.name);
  if (github) {
    const summary = stepSummary(s);
    return {
      name: github[1] === "get_me" ? "Read account" : "Search repositories",
      summary: summary === `github: ${github[1]}` ? "GitHub" : summary,
    };
  }
  return { name: stepName(s.name), summary: stepSummary(s) };
}

/** A step's summary as shown: none when it only repeats the tool's name. */
function stepSummary(s: ToolStep): string {
  const summary = stripControl(s.summary).trim();
  const bare = s.name.replace(/^(?:mcp__.+?__|ion__)(?=[^_])/, "");
  if (summary === `codex_apps: ${bare}` && appProvider(s)) return "";
  const same = [s.name, bare, stepName(s.name)].some((n) => n.toLowerCase() === summary.toLowerCase());
  return same ? "" : summary;
}

/** Ticks once a second while `live`, so a live run's time moves. */
function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  return now;
}

function ToolDetails({ s }: { s: ToolStep }) {
  const provider = appProvider(s);
  if (!provider && !s.input && !s.output) return null;
  return (
    <div className="wg">
      {provider && <small>{provider}</small>}
      {s.input && <pre>{stripControl(s.input)}</pre>}
      {s.output && <pre>{stripControl(s.output)}</pre>}
    </div>
  );
}

/** A tool step: its icon (or a spinner while it runs), name and argument; opens to its input and output. */
const ToolRow = memo(function ToolRow({ s, live }: { s: ToolStep; live: boolean }) {
  const [open, setOpen] = useState(false);
  const running = live && s.ok === undefined;
  const { name, summary } = stepText(s);
  // The kind its agent reported, only among the lab's (never an object's own key: "constructor").
  const known = Object.hasOwn(ICONS, s.toolKind) ? ICONS[s.toolKind] : undefined;
  const Icon = s.ok === false ? CircleAlert : (known ?? Wrench);
  let state = s.ok === false ? "err" : "ok";
  if (running) state = "run";
  return (
    <div className={`ws w-${state}`} onClick={() => setOpen(!open)}>
      <Icon />
      <div className="wl">
        <b className={running ? "now" : undefined} title={stepHover(s.name)}>
          {name}
        </b>
        {summary && (
          <>
            {" "}
            <code>{summary}</code>
          </>
        )}
        {open && <ToolDetails s={s} />}
      </div>
      <span />
    </div>
  );
});

/** A thinking step: "Thought for 4s" and what it thought (clamped; click for all of it). */
const ThinkRow = memo(function ThinkRow({ s }: { s: Extract<Step, { kind: "think" }> }) {
  const [full, setFull] = useState(false);
  const secs = Math.max(1, Math.round((Date.parse(s.to) - Date.parse(s.from)) / 1000));
  return (
    <div className={`ws think${full ? " full" : ""}`} onClick={s.text ? () => setFull(!full) : undefined}>
      <Brain />
      <div className="wl">
        <b>{s.pending ? "Thinking" : `Thought for ${duration(secs)}`}</b>
        {s.text && <p>{stripControl(s.text)}</p>}
      </div>
      <span />
    </div>
  );
});

/** The step a live run is on, for its header. */
const current = (w: Work) => {
  const last = w.steps.at(-1);
  if (last?.kind !== "tool") return "Thinking";
  const { name, summary } = stepText(last);
  return summary ? `${name} ${summary}` : name;
};

export function WorkDisclosure({
  heading,
  beside,
  children,
}: {
  heading: ReactNode;
  beside?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`work${open ? " open" : ""}`}>
      <button className="wh" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight className="cv" />
        {heading}
      </button>
      {beside}
      {open && <div className="wb">{children}</div>}
    </div>
  );
}

export function WorkSteps({ steps, live = false }: { steps: Work["steps"]; live?: boolean }) {
  return steps.map((s, i) =>
    s.kind === "tool" ? <ToolRow key={i} s={s} live={live} /> : <ThinkRow key={i} s={s} />,
  );
}

/**
 * One turn's work, as the lab's `.work`: "Worked for 2m 04s" (or "Thought for" with no tools), closed once done;
 * while live, a spinner, the current step and the time so far.
 */
export const WorkBlock = memo(function WorkBlock({
  w,
  foldSubagents = false,
  liveLabel,
}: {
  w: Work;
  foldSubagents?: boolean;
  liveLabel?: string | undefined;
}) {
  const live = !w.ended;
  const now = useNow(live);
  const steps = foldSubagents ? w.steps.filter((s) => s.kind !== "tool" || !s.folded) : w.steps;
  if (!steps.length) return null;
  const tools = steps.some((s) => s.kind === "tool");
  const Head = tools ? Wrench : Sparkles;
  const heading = live ? (
    <>
      <span className="now">{liveLabel ?? current({ ...w, steps })}</span>
      {/* Under a second, no time: "0s" says nothing. */}
      {workSeconds(w, now) > 0 && <span className="wn">· {duration(workSeconds(w, now))}</span>}
    </>
  ) : (
    <>
      <Head />
      <span>{doneLabel(tools ? "Worked" : "Thought", workSeconds(w))}</span>
    </>
  );
  return (
    <WorkDisclosure heading={heading}>
      <WorkSteps steps={steps} live={live} />
    </WorkDisclosure>
  );
});
