import { ApiCallError, type IonClient } from "@ion/client/browser";
import { isTauri } from "@tauri-apps/api/core";
import type { FileDiff } from "@ion/schema";
import {
  Bot,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Cpu,
  Eye,
  File as FileIcon,
  FolderOpen,
  FolderTree,
  GitCompare,
  SquareTerminal,
} from "@ion/design-system";
import { Allowed, type AllowedLines } from "./Allowed.js";
import { InChat, useArtifacts } from "./Artifacts.js";
import { Preview, Tasks } from "./Preview.js";
import { Fragment, lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { diffLines, fileMark, treeOf } from "./diffLines.js";
import { Resizer } from "./Resizer.js";
import { Subagents, type SubagentPanel } from "./Subagents.js";

const SETTLE_MS = 500;
const TerminalPanel = lazy(async () => ({ default: (await import("./TerminalPanel.js")).TerminalPanel }));

/** A chat's changes as read: null until the first read. */
export type Changes = {
  diff: { files: FileDiff[]; omitted?: number } | null;
  error: string | null;
  /** The version they were read for: the preview reads its file again when it moves. */
  version?: number;
};

const fileId = (path: string) => `file-${encodeURIComponent(path)}`;

const File = memo(function File(p: { f: FileDiff; open: boolean; toggle: (path: string) => void }) {
  const { f, open, toggle } = p;
  const id = fileId(f.path);
  const linesId = `diff-lines-${id}`;
  return (
    <section id={id} className="diff-file">
      <button
        className="fh"
        type="button"
        aria-expanded={open}
        aria-controls={linesId}
        onClick={() => toggle(f.path)}
      >
        <ChevronDown aria-hidden="true" />
        <span className="sp" title={f.path}>
          {f.path}
        </span>
        {f.added > 0 && <span className="plus">+{f.added}</span>}
        {f.removed > 0 && <span className="minus">−{f.removed}</span>}
      </button>
      <div id={linesId} hidden={!open}>
        {open && <DiffContent patch={f.patch} truncated={f.truncated} />}
      </div>
    </section>
  );
});

const DiffContent = memo(function DiffContent(p: { patch: string; truncated: boolean | undefined }) {
  return (
    <>
      {diffLines(p.patch).map((l, i) => (
        <div key={i} className={`ln ${l.kind}`}>
          <span className="n">{l.n}</span>
          <span className="s">{l.sign}</span>
          <span>{l.text}</span>
        </div>
      ))}
      {p.truncated && <div className="ln h">Too long to show in full</div>}
    </>
  );
});

const MARK_COLOR: Record<string, string | undefined> = { A: "var(--good)" };

/** The lab's Files tab: the changed files by folder, each with its mark. */
function Tree({ files, onPick }: { files: FileDiff[]; onPick?: (path: string) => void }) {
  const marks = new Map(files.map((f) => [f.path, fileMark(f.patch)]));
  return (
    <div className="tree">
      <div className="lh2">Changed files</div>
      {treeOf(files.map((f) => f.path)).map((g) => (
        <Fragment key={g.folder}>
          {g.folder && (
            <div>
              <FolderOpen />
              {g.folder}
            </div>
          )}
          {g.files.map((name) => {
            const path = g.folder ? `${g.folder}/${name}` : name;
            const mark = marks.get(path)!;
            // A file opens in the preview (when there's a chat to read it from).
            return (
              <button
                type="button"
                key={name}
                className="trow2"
                disabled={!onPick}
                style={g.folder ? { paddingLeft: 26 } : undefined}
                onClick={() => onPick?.(path)}
              >
                <FileIcon />
                {name}
                <span className="x" style={{ color: MARK_COLOR[mark] }}>
                  {mark}
                </span>
              </button>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}

type Tab = "diff" | "files" | "preview" | "tasks" | "subagents" | "terminal";

/** The lab's .ttabs: Changes and Files; with a chat, also Preview and Tasks (what's running, with PIDs). */
function Tabs(p: { tab: Tab; onTab: (t: Tab) => void; live: boolean; subagents: boolean }) {
  const { tab, onTab, live, subagents } = p;
  const one = (t: Tab, title: string, Icon: typeof GitCompare) => (
    <button
      className={`ib${tab === t ? " on" : ""}`}
      type="button"
      role="tab"
      aria-selected={tab === t}
      aria-label={title}
      title={title}
      onClick={() => onTab(t)}
    >
      <Icon />
    </button>
  );
  return (
    <div className="ttabs" role="tablist" aria-label="Panel">
      {one("diff", "Changes", GitCompare)}
      {one("files", "Files", FolderTree)}
      {live && one("preview", "Preview", Eye)}
      {live && one("tasks", "Tasks", Cpu)}
      {subagents && one("subagents", "Subagents", Bot)}
      {live && isTauri() && one("terminal", "Terminal", SquareTerminal)}
    </div>
  );
}

/** The chat's changes: read when it opens, then again once a burst of edits settles. */
export function useDiff(client: IonClient, chatId: string, version: number): Changes {
  const [diff, setDiff] = useState<{ files: FileDiff[]; omitted?: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void client.call("chat.diff", { chatId }).then(
        (r) => {
          if (!live) return;
          setDiff(r);
          setError(null);
        },
        (e: unknown) => live && setError(e instanceof ApiCallError ? e.message : "Couldn't read the changes"),
      );
    // At once when a chat opens; after that, once a burst of edits has settled.
    const opening = shown.current !== chatId;
    shown.current = chatId;
    const timer = opening ? undefined : setTimeout(read, SETTLE_MS);
    if (opening) read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, chatId, version]);
  return { diff, error, version };
}

/**
 * What the chat changed in its worktree (its own branch, new files included). `version` changes whenever the
 * chat does something, and the changes are read again.
 */
/** A file picked in the conversation; `n` counts picks, so each one scrolls (once). */
export type Focus = { path: string; n: number };

type Disclosure = { open: boolean; exceptions: Set<string> };

function DiffActions({ setOpen }: { setOpen: (open: boolean) => void }) {
  return (
    <div className="diff-actions" role="group" aria-label="File diffs">
      <button
        className="ib"
        type="button"
        aria-label="Expand all files"
        title="Expand all files"
        onClick={() => setOpen(true)}
      >
        <ChevronsUpDown />
      </button>
      <button
        className="ib"
        type="button"
        aria-label="Collapse all files"
        title="Collapse all files"
        onClick={() => setOpen(false)}
      >
        <ChevronsDownUp />
      </button>
    </div>
  );
}

function DiffFiles(p: { active: boolean; files: FileDiff[]; focus: Focus | null | undefined }) {
  const { active, files, focus } = p;
  const [disclosure, setDisclosure] = useState<Disclosure>(() => ({ open: true, exceptions: new Set() }));
  const shown = useRef(0);
  const toggle = useCallback((path: string) => {
    setDisclosure(({ open, exceptions }) => {
      const next = new Set(exceptions);
      if (!next.delete(path)) next.add(path);
      return { open, exceptions: next };
    });
  }, []);
  useEffect(() => {
    if (!active || !focus || focus.n === shown.current) return;
    const file = document.getElementById(fileId(focus.path));
    if (!file) return;
    shown.current = focus.n;
    setDisclosure(({ open, exceptions }) => {
      const next = new Set(exceptions);
      if (open) next.delete(focus.path);
      else next.add(focus.path);
      return { open, exceptions: next };
    });
    file.scrollIntoView?.({ block: "start" });
  }, [active, files, focus]);
  if (!active || !files.length) return null;
  const isOpen = (path: string) => disclosure.open !== disclosure.exceptions.has(path);
  return (
    <div className="code">
      <DiffActions setOpen={(open) => setDisclosure({ open, exceptions: new Set() })} />
      {files.map((f) => (
        <File key={f.path} f={f} open={isOpen(f.path)} toggle={toggle} />
      ))}
    </div>
  );
}

type PanelProps = Changes & {
  focus?: Focus | null;
  /** The chat, for the Preview and Tasks tabs. */
  client?: IonClient;
  chatId?: string;
  /** What's allowed past ion's sandbox for the chat, in its Files tab. */
  allowed?: AllowedLines;
  subagents?: SubagentPanel;
};

type ChatTabsProps = { tab: Tab; client: IonClient; chatId: string; files: FileDiff[]; pick: string | null };

/**
 * The chat's own tabs: a file as it is (the one picked, else the first the chat didn't delete), and what's still
 * running in its worktree.
 */
function ChatTabs(p: ChatTabsProps & { version?: number }) {
  const deleted = (path: string) => p.files.some((f) => f.path === path && fileMark(f.patch) === "D");
  const path = p.pick ?? p.files.find((f) => !deleted(f.path))?.path ?? null;
  if (p.tab === "preview")
    return (
      <Preview
        client={p.client}
        chatId={p.chatId}
        path={path}
        deleted={path !== null && deleted(path)}
        {...(p.version !== undefined ? { version: p.version } : {})}
      />
    );
  if (p.tab === "tasks") return <Tasks client={p.client} chatId={p.chatId} />;
  return null;
}

function ChangeTabs(p: {
  tab: Tab;
  files: FileDiff[];
  focus: Focus | null | undefined;
  read: boolean;
  onPick: ((path: string) => void) | undefined;
}) {
  const quiet = p.read && (p.tab === "diff" || p.tab === "files");
  return (
    <>
      <DiffFiles active={p.tab === "diff"} files={p.files} focus={p.focus} />
      {p.tab === "files" && p.files.length > 0 && (
        <Tree files={p.files} {...(p.onPick ? { onPick: p.onPick } : {})} />
      )}
      {quiet && !p.files.length && <div className="changes-empty">No changes</div>}
    </>
  );
}

type BodyProps = Omit<PanelProps, "subagents"> & {
  tab: Tab;
  pick: string | null;
  onPick: (path: string) => void;
};

function PanelBody({ diff, error, client, chatId, version, allowed, tab, pick, onPick, focus }: BodyProps) {
  const { omitted = 0, files = [] } = diff ?? {};
  const chat = client && chatId ? { client, chatId } : null;
  // What the chat made that isn't among its changes (screenshots, builds), kept while you're on other tabs.
  const made = useArtifacts(client, chatId, tab === "files", files);
  const inChat = tab === "files" && made.length > 0;
  if (tab === "subagents") return null;
  return (
    <>
      {error && <div className="changes-empty">{error}</div>}
      <Allowed allowed={allowed} shown={tab === "files"} />
      {inChat && <InChat made={made} onOpen={onPick} />}
      <ChangeTabs
        tab={tab}
        files={files}
        focus={focus}
        read={diff !== null && !error && !inChat}
        onPick={chat ? onPick : undefined}
      />
      {chat && <ChatTabs tab={tab} {...chat} files={files} pick={pick} version={version} />}
      {omitted > 0 && <div className="changes-empty">{omitted} more files not shown</div>}
    </>
  );
}

export function ToolsPanel({ focus, subagents, ...props }: PanelProps) {
  const subagentFocus = subagents?.focus;
  const startsAtSubagents = subagentFocus || (subagents?.workers.length && !props.client);
  const [tab, setTab] = useState<Tab>(() => (startsAtSubagents ? "subagents" : "diff"));
  const [pick, setPick] = useState<string | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const focusNumber = focus?.n;
  useEffect(() => {
    if (focusNumber) setTab("diff");
  }, [focusNumber]);
  useEffect(() => {
    if (subagentFocus) setTab("subagents");
  }, [subagentFocus]);
  const open = (path: string) => {
    setPick(path);
    setTab("preview");
  };
  const selectTab = (next: Tab) => {
    if (next === "terminal") setTerminalOpen(true);
    setTab(next);
  };
  return (
    <aside className="tools" aria-label="Changes">
      <Resizer name="--tools-w" label="Panel width" initial={400} min={300} max={760} edge="left" />
      <Tabs
        tab={tab}
        onTab={selectTab}
        live={Boolean(props.client && props.chatId)}
        subagents={Boolean(subagents)}
      />
      <div className="panel" hidden={tab === "terminal"}>
        <PanelBody
          {...props}
          {...(focus !== undefined ? { focus } : {})}
          tab={tab}
          pick={pick}
          onPick={open}
        />
        {subagents && tab === "subagents" && <Subagents {...subagents} />}
      </div>
      <ChatTerminal chatId={props.chatId} started={terminalOpen} visible={tab === "terminal"} />
    </aside>
  );
}

function ChatTerminal(p: { chatId: string | undefined; started: boolean; visible: boolean }) {
  if (!p.chatId || !p.started) return null;
  return (
    <div className="panel terminal-panel" hidden={!p.visible}>
      <Suspense fallback={<div role="status">Starting Terminal…</div>}>
        <TerminalPanel key={p.chatId} chatId={p.chatId} />
      </Suspense>
    </div>
  );
}
