import type { IonClient } from "@ion/client/browser";
import { FolderOpen, ListTodo, type LucideIcon, MessagesSquare, NotebookText } from "@ion/design-system";
import type { IonInfo, MemoryInfo } from "@ion/schema";
import { type ReactNode, useState } from "react";
import { type Run, useCallError } from "../callError.js";
import { relTime } from "../chats/live.js";
import type { SettingsAt } from "../goto.js";
import { CANT_OPEN } from "../opener.js";
import type { SettingsData } from "./data.js";
import { IconTabs } from "./IconTabs.js";
import { type MemoryData, scopeOf, sharable, useMemory, useSearch, whoOf } from "./memory-data.js";
import { DreamRow, Tidied, tidiedByIon } from "./MemoryDream.js";
import { MemoryFile } from "./MemoryFile.js";
import { Nothing, TypeIcon } from "./memory-parts.js";
import { MemoryTodos } from "./MemoryTodos.js";
import { More } from "./More.js";
import { OpenPath } from "./OpenPath.js";
import { Switch } from "./Switch.js";
import { projectName } from "../projectName.js";
import { clearing, ErrorLine, HeadMark, Mark } from "./marks.js";
import { toast } from "../toast.js";

type Tab = "all" | "todos";
const TABS: [Tab, string, LucideIcon][] = [
  ["all", "Memory", NotebookText],
  ["todos", "To-dos", ListTodo],
];

type RowProps = { m: MemoryInfo; ions: IonInfo[]; client: IonClient; run: Run; onOpen: () => void };

/**
 * A memory file: its type, name (a chat's preference says Suggested, with Keep), description, who changed it last
 * and when; your own files have Shared with chats. Clicking it opens its text.
 */
function MemoryRow({ m, ions, client, run, onOpen }: RowProps) {
  const share = (on: boolean) =>
    run(client.call("memory.read", { name: m.memoryId }), (f) =>
      run(client.call("memory.write", { path: m.memoryId, see: on ? "chats" : "ions", expect: f.hash })),
    );
  return (
    <div className="trow mrow2" onClick={onOpen}>
      <TypeIcon m={m} />
      <div>
        {/* A click (or Enter) here reaches the row, which opens it: once. */}
        <button type="button" className="tname lnk">
          {m.name}
        </button>
        {m.suggested && <span className="chip">Suggested</span>}
        {tidiedByIon(m) && <span className="chip">Tidied by ion</span>}
        {m.problem && <Mark kind="alert" text={m.problem} />}
        <div className="s">
          {/* A to-do's description is often its name: said once. */}
          {m.description !== m.name && <span className="clamp">{m.description}</span>}
          <span className="mby">{`${whoOf(m, ions)} · ${relTime(m.writtenAt)}`}</span>
        </div>
      </div>
      <span className="hsup" />
      {/* The row opens its text; its own controls don't. */}
      <div className="acts2" onClick={(e) => e.stopPropagation()}>
        {m.suggested && (
          <button
            className="btn"
            type="button"
            onClick={() => run(client.call("memory.keep", { path: m.memoryId }), () => toast("Kept"))}
          >
            Keep
          </button>
        )}
        {sharable(m) && (
          // What the switch shares, as an icon named on hover (task review, 2026-11-22).
          <span className="msee" title="Shared with chats">
            <MessagesSquare />
            <Switch label="Shared with chats" on={m.see === "chats"} onPick={share} />
          </span>
        )}
      </div>
    </div>
  );
}

/** You, then each project: whose files the list shows. */
function Scopes(p: { scope: string; data: SettingsData; onPick: (s: string) => void }) {
  const all = [["you", "You"], ...p.data.projects.map((x) => [x.id, projectName(x.id, x.name)])] as const;
  return (
    <div className="mscope" role="group" aria-label="Whose">
      {all.map(([id, name]) => (
        <button
          key={id}
          type="button"
          className={`chip tog${p.scope === id ? " on" : ""}`}
          aria-pressed={p.scope === id}
          onClick={() => p.onPick(id)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

/**
 * Off everywhere, the projects you kept on, in one quiet line ("On in Shop, Notes"; review of #34, 2026-11-23).
 */
function StillOn({ data }: { data: SettingsData }) {
  const m = data.settings?.memory;
  if (!m || m.on) return null;
  const on = data.projects.filter((x) => m.projects[x.id]).map((x) => projectName(x.id, x.name));
  return on.length ? <span className="when">{`On in ${on.join(", ")}`}</span> : null;
}

/**
 * Remember: memory on or off, everywhere (`projectId` absent; yours follow it) or in one project (the user,
 * 2026-11-23). Off, agents and ions get none and nothing new is written; the files stay here.
 */
function RememberRow(p: {
  data: SettingsData;
  client: IonClient;
  run: Run;
  projectId?: string;
  name?: string;
  /** The last line of its group (yours: More). */
  children?: ReactNode;
}) {
  const m = p.data.settings?.memory;
  if (!m) return null;
  const label = p.name ? `Remember ${p.name}` : "Remember";
  const on = p.projectId === undefined ? m.on : (m.projects[p.projectId] ?? m.on);
  const set = (to: boolean) => {
    const memory = p.projectId === undefined ? { on: to } : { projects: { [p.projectId]: to } };
    p.run(p.client.call("settings.set", { patch: { memory } }), () => p.data.reload());
  };
  return (
    <div className="group">
      <div className="srow">
        <div className="g">
          <span className="slot">
            <NotebookText />
            {label}
          </span>
        </div>
        {p.projectId === undefined && <StillOn data={p.data} />}
        <Switch label={label} on={on} onPick={set} />
      </div>
      {p.children}
    </div>
  );
}

/** Remember; Dream under its More until it's on or has tidied once (Plan 21 Task 4); what it tidied. */
function RememberAndTidy(p: Pick<ListProps, "mem" | "data" | "client" | "run" | "more">) {
  const [more, setMore] = useState(p.more === true);
  const tidyUsed = (p.data.settings?.dream?.mode ?? "off") !== "off" || !!p.mem.tidied;
  return (
    <>
      <RememberRow data={p.data} client={p.client} run={p.run}>
        {!tidyUsed && <More open={more} onOpen={setMore} />}
      </RememberRow>
      {(more || tidyUsed) && <DreamRow client={p.client} data={p.data} run={p.run} />}
      <Tidied tidied={p.mem.tidied} client={p.client} run={p.run} />
    </>
  );
}

/**
 * Remember, then Dream and what it tidied (under More until used), then your files or a project's (You, then
 * each project), searched by words; a row opens its text.
 */
type Filter = { scope: string; q: string };
type ListProps = {
  mem: MemoryData;
  data: SettingsData;
  client: IonClient;
  run: Run;
  onOpen: (path: string) => void;
  /** Whose and which words (kept while a file is open, so Back returns to them). */
  filter: Filter;
  setFilter: (f: Filter) => void;
  /** Dream's More starts open (Search found it: Plan 21 Task 6). */
  more?: boolean;
};

function MemoryList(p: ListProps) {
  const { scope, q } = p.filter;
  const setScope = (s: string) => p.setFilter({ ...p.filter, scope: s });
  const setQ = (w: string) => p.setFilter({ ...p.filter, q: w });
  const found = useSearch(p.client, q, scope, p.mem.files);
  const shown = (found ?? p.mem.files).filter((m) => scopeOf(m) === scope);
  const project = p.data.projects.find((x) => x.id === scope);
  return (
    <>
      <RememberAndTidy mem={p.mem} data={p.data} client={p.client} run={p.run} more={p.more} />
      <Scopes scope={scope} data={p.data} onPick={setScope} />
      {project && (
        <RememberRow
          data={p.data}
          client={p.client}
          run={p.run}
          projectId={project.id}
          name={projectName(project.id, project.name)}
        />
      )}
      <input
        className="fin msearch"
        type="search"
        placeholder="Search"
        aria-label="Search memory"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {shown.length ? (
        <div className="group">
          {shown.map((m) => (
            <MemoryRow
              key={m.memoryId}
              m={m}
              ions={p.data.ions}
              client={p.client}
              run={p.run}
              onOpen={() => p.onOpen(m.memoryId)}
            />
          ))}
        </div>
      ) : (
        <Nothing text={found ? "Nothing found" : "No memory"} />
      )}
    </>
  );
}

/** Memory's bar: its tabs, one marker for files that can't be read (each line on hover; the user, 2026-11-29), Open. */
function MemoryBar(p: {
  tab: Tab;
  setTab: (t: Tab) => void;
  folder: MemoryData["folder"];
  onCantOpen: (failed: boolean) => void;
}) {
  return (
    <div className="tabs2">
      <IconTabs label="Memory" tabs={TABS} tab={p.tab} onPick={p.setTab} />
      {p.folder && (
        <>
          <HeadMark lines={p.folder.problems ?? []} />
          <OpenPath path={p.folder.path} name="Open memory folder" icon={FolderOpen} onFail={p.onCantOpen} />
        </>
      )}
    </div>
  );
}

/** Where Settings → Memory opened (`at`), and whether Dream's More starts open (`more`: Search found it). */
type MemoryProps = { client: IonClient; data: SettingsData; at?: SettingsAt | null; more?: boolean };

/**
 * Settings → Memory, as the lab's renderMemory: ion's memory files, yours and each project's, with search; a row opens
 * its text (Open, History, Forget). To-dos: yours and every project's. `at`: opened at the to-dos (ion chief's count).
 */
export function Memory({ client, data, at, more }: MemoryProps) {
  const mem = useMemory(client);
  const [tab, setTab] = useState<Tab>(at?.kind === "todos" ? "todos" : "all");
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>({ scope: "you", q: "" });
  const [cantOpen, setCantOpen] = useState(false);
  const [error, run, clear] = useCallError();
  if (open)
    return (
      <MemoryFile
        client={client}
        path={open}
        folder={mem.folder?.path ?? null}
        ions={data.ions}
        onBack={() => setOpen(null)}
      />
    );
  return (
    <div>
      <MemoryBar tab={tab} setTab={setTab} folder={mem.folder} onCantOpen={setCantOpen} />
      <ErrorLine
        error={error ?? (cantOpen ? CANT_OPEN : null)}
        onClear={clearing(clear, () => setCantOpen(false))}
      />
      {tab === "todos" ? (
        <MemoryTodos files={mem.files} projects={data.projects} client={client} run={run} />
      ) : (
        <MemoryList
          mem={mem}
          data={data}
          client={client}
          run={run}
          onOpen={setOpen}
          filter={filter}
          setFilter={setFilter}
          more={more}
        />
      )}
    </div>
  );
}
