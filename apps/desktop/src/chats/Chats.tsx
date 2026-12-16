import type { IonClient } from "@ion/client/browser";
import type { ChatInfo, HarnessInfo, ProjectInfo } from "@ion/schema";
import { Ghost, PanelRight } from "@ion/design-system";
import { useCallback, useEffect, useState } from "react";
import { AllowedPanel, type AllowedLines, useAllowed } from "./Allowed.js";
import { type Changes, type Focus, ToolsPanel, useDiff } from "./ToolsPanel.js";
import { ChatView, Starting, useTimeline } from "./ChatView.js";
import { Composer } from "./Composer.js";
import { QuestionBar } from "./QuestionBar.js";
import { Resizer } from "./Resizer.js";
import { Sidebar } from "./Sidebar.js";
import { useLive } from "./live.js";
import { FirstRun } from "../start/FirstRun.js";
import { FirstAnswer } from "../start/FirstAnswer.js";
import type { Item, Timeline } from "./timeline.js";
import { NO_PROJECT, projectName } from "../projectName.js";
import type { SubagentFocus, SubagentPanel } from "./Subagents.js";

type Question = Extract<Item, { kind: "question" }>;

/** The side panel's state for the window: closed to start; picking a changed file opens it at that file. */
function usePanel(): Panel {
  const [open, setOpen] = useState(false);
  // A count with the path, so picking the same file again scrolls to it again.
  const [focus, setFocus] = useState<Focus | null>(null);
  const [subagent, setSubagent] = useState<(SubagentFocus & { chatId: string }) | null>(null);
  const showFile = useCallback((path: string) => {
    setSubagent(null);
    setFocus((f) => ({ path, n: (f?.n ?? 0) + 1 }));
    setOpen(true);
  }, []);
  const showSubagent = useCallback((chatId: string, id: string) => {
    setFocus(null);
    setSubagent({ chatId, id });
    setOpen(true);
  }, []);
  return {
    open,
    focus,
    subagent,
    toggle: () => setOpen((o) => !o),
    show: showFile,
    showSubagent,
  };
}

/** The sidebar's actions, sent to ion; a refusal shows nowhere new (the list simply doesn't change). */
function sidebarActions(
  client: IonClient,
  open: { id: string | null; set: (id: string | null) => void },
  onProjects: () => void,
) {
  const [openId, setOpenId] = [open.id, open.set];
  const act = (f: () => Promise<unknown>) => void f().catch(() => {});
  return {
    onNewProject: (name: string) =>
      client.call("project.create", { name }).then((made) => {
        onProjects();
        return made.id;
      }),
    onAddFolder: (path: string, confirm?: boolean) =>
      client.call("projects.add", { path, ...(confirm ? { confirm } : {}) }).then((added) => {
        onProjects();
        return added;
      }),
    onRename: (chatId: string, title: string) => act(() => client.call("chat.rename", { chatId, title })),
    onRemember: (chatId: string, on: boolean) => act(() => client.call("chat.remember", { chatId, on })),
    onRenameProject: (projectId: string, name: string) =>
      act(() => client.call("project.rename", { projectId, name }).then(onProjects)),
    onRemoveProject: (projectId: string) =>
      act(() => client.call("project.remove", { projectId }).then(onProjects)),
    onStar: (projectId: string, starred: boolean) =>
      act(() => client.call("project.star", { projectId, starred }).then(onProjects)),
    onArchive: (chatId: string) => {
      if (chatId === openId) setOpenId(null);
      act(() => client.call("chat.archive", { chatId }));
    },
  };
}

/** The lab's chat header: title, project, and the panel toggle when there's a worktree (`panel` not null). */
function ChatHead(p: { chat: ChatInfo; panel: boolean | null; onPanel: () => void; why: string | null }) {
  const { chat, panel, onPanel } = p;
  return (
    <header className="head" data-tauri-drag-region>
      <span className="title" title={chat.title}>
        {chat.title}
      </span>
      <span className="muted">
        {chat.projectId &&
          (chat.by === "ion" ? `${projectName(chat.projectId)}'s ion` : projectName(chat.projectId))}
      </span>
      {/* Why Pick by usage put the chat on its agent, in one line (the user, 2026-11-22). */}
      {p.why && (
        <span className="muted why" title={p.why}>
          {p.why}
        </span>
      )}
      <span className="sp" />
      {panel !== null && (
        <button
          type="button"
          className={`ib${panel ? " on" : ""}`}
          aria-label={panel ? "Hide changes" : "Show changes"}
          aria-pressed={panel}
          onClick={onPanel}
        >
          <PanelRight />
        </button>
      )}
    </header>
  );
}

/** The side panel: one choice for the window, closed until you open it; `focus` is a file to show. */
type Panel = {
  open: boolean;
  toggle: () => void;
  focus: Focus | null;
  show: (path: string) => void;
  subagent: (SubagentFocus & { chatId: string }) | null;
  showSubagent: (chatId: string, id: string) => void;
};

/** The side panel: the chat's changes, files and what's allowed for it; with no worktree, only what's allowed. */
function SidePanel(p: {
  client: IonClient;
  chatId: string;
  changes: Changes;
  allowed: AllowedLines;
  hasWorktree: boolean;
  panel: Panel;
  subagents: SubagentPanel;
}) {
  if (!p.hasWorktree && !p.subagents.workers.length) return <AllowedPanel allowed={p.allowed} />;
  return (
    <ToolsPanel
      {...(p.hasWorktree
        ? {
            ...p.changes,
            focus: p.panel.focus,
            client: p.client,
            chatId: p.chatId,
          }
        : { diff: null, error: null })}
      subagents={p.subagents}
      allowed={p.allowed}
    />
  );
}

/**
 * What the side panel shows for a chat: its changes (with a worktree) and what's allowed for it. A chat with no
 * worktree still has a panel when something is allowed for it (its project's Always, at least).
 */
function useSide(client: IonClient, chat: ChatInfo, t: { changes: number; items: { kind: string }[] }) {
  const hasWorktree = Boolean(chat.branch) && !chat.archived;
  const changes = useDiff(client, chat.chatId, t.changes);
  // Read again after the chat does something, and after each answer (Always or Allow once adds a line; tour, 2026-11-29).
  const answered = t.items.filter(
    (i) => i.kind === "question" && (i as { resolved?: boolean }).resolved,
  ).length;
  const allowed = useAllowed(client, chat.chatId, `${t.changes}:${answered}`);
  return { hasWorktree, changes, allowed, sidePanel: hasWorktree || allowed.lines.length > 0 };
}

type OpenChatProps = {
  client: IonClient;
  chat: ChatInfo;
  harnesses: HarnessInfo[];
  onBrainOpen: () => void;
  panel: Panel;
  /** Your first run's chat: after its first answer, one line points to what ion remembers (once). */
  only: (() => void) | null;
};

function ChatFooter(
  p: Pick<OpenChatProps, "client" | "chat" | "harnesses" | "onBrainOpen" | "only"> & { timeline: Timeline },
) {
  const { client, chat, harnesses, onBrainOpen, only, timeline: t } = p;
  const open = t.items.filter((i): i is Question => i.kind === "question" && !i.resolved).at(-1);
  const seen = only && !t.running && chat.lastRunStatus === "done" ? only : null;
  return (
    <div className="foot">
      <div className="fcol">
        {seen && <FirstAnswer client={client} onSeen={seen} />}
        {open && <QuestionBar key={open.needId} client={client} question={open} />}
        <Composer
          client={client}
          harnesses={harnesses}
          onBrainOpen={onBrainOpen}
          to={{ chatId: chat.chatId }}
          running={t.running}
          locked={Boolean(open)}
          harness={t.harness}
          current={t}
          why={t.routed}
          onSent={() => {}}
        />
      </div>
    </div>
  );
}

/** An open chat: its header, timeline, any open question, and the message box. */
function OpenChat({ client, chat, harnesses, onBrainOpen, panel, only }: OpenChatProps) {
  const t = useTimeline(client, chat.chatId);
  const side = useSide(client, chat, t);
  const workers = Object.values(t.subagents);
  const subagents = {
    workers,
    harnesses,
    focus: panel.subagent?.chatId === chat.chatId ? panel.subagent : null,
  };
  const hasPanel = side.sidePanel || workers.length > 0;
  const head = hasPanel ? panel.open : null;
  const showPanel = hasPanel && panel.open;
  const { showSubagent } = panel;
  const openSubagent = useCallback(
    (id: string) => showSubagent(chat.chatId, id),
    [chat.chatId, showSubagent],
  );
  return (
    <div className={`chat-layout${showPanel ? "" : " solo"}`}>
      <main className="chat">
        <ChatHead chat={chat} panel={head} onPanel={panel.toggle} why={t.routed} />
        <div className="convo">
          <ChatView
            timeline={t}
            onFile={side.hasWorktree ? panel.show : undefined}
            onSubagent={openSubagent}
          />
          <ChatFooter {...{ client, chat, harnesses, onBrainOpen, only }} timeline={t} />
        </div>
      </main>
      {showPanel && (
        <SidePanel {...side} client={client} chatId={chat.chatId} panel={panel} subagents={subagents} />
      )}
    </div>
  );
}

/** A new chat's head: Don't remember (the lab's ghost; review of #34, 2026-11-23), pressed while it's on. */
function NewHead(p: { noMemory: boolean; onNoMemory: (on: boolean) => void }) {
  return (
    <header className="head" data-tauri-drag-region>
      <span className="sp" />
      <button
        className={`ib${p.noMemory ? " on" : ""}`}
        type="button"
        title="Don't remember"
        aria-label="Don't remember"
        aria-pressed={p.noMemory}
        onClick={() => p.onNoMemory(!p.noMemory)}
      >
        <Ghost />
      </button>
    </header>
  );
}

/** The projects a new chat can go in: ion's `default` first. */
const projectOptions = (projects: ProjectInfo[]) => [
  { id: "default", name: NO_PROJECT },
  ...projects.filter((p) => p.id !== "default").map((p) => ({ id: p.id, name: p.name ?? p.id })),
];

/**
 * A new chat: which project it's in, then the message box. It starts where you are (the user, 2026-11-29): the project
 * the sidebar shows, else No project; its pill is a folder icon with the name on hover, in words only when it's
 * somewhere you didn't choose (No project, with the sidebar on All projects).
 */
function NewChat(props: {
  client: IonClient;
  projects: ProjectInfo[];
  /** The project the sidebar shows (null: All projects). */
  here: string | null;
  harnesses: HarnessInfo[];
  onSent: (chatId: string) => void;
  onBrainOpen: () => void;
}) {
  const [picked, setProjectId] = useState<string | null>(null);
  const here = props.here && props.projects.some((p) => p.id === props.here) ? props.here : null;
  const projectId = picked ?? here ?? "default";
  const quiet = picked !== null || here !== null;
  // Your first message, shown at once while ion makes the chat (ion can take a moment).
  const [sending, setSending] = useState<string | null>(null);
  // Don't remember: the chat gets no memory and writes none.
  const [noMemory, setNoMemory] = useState(false);
  return (
    <>
      <NewHead noMemory={noMemory} onNoMemory={setNoMemory} />
      {sending !== null && (
        <div className="msgs">
          <div className="col">
            <div className="u">{sending}</div>
            <Starting />
          </div>
        </div>
      )}
      <div className="empty" hidden={sending !== null}>
        <div className="inner">
          <h3>What are we working on?</h3>
          <Composer
            client={props.client}
            harnesses={props.harnesses}
            onBrainOpen={props.onBrainOpen}
            to={{ projectId: projectId === "default" ? null : projectId }}
            running={null}
            project={{
              value: projectId,
              options: projectOptions(props.projects),
              onChange: setProjectId,
              quiet,
            }}
            onSending={setSending}
            onSent={props.onSent}
            auto
            noMemory={noMemory}
          />
        </div>
      </div>
    </>
  );
}

/** No chat open: the first run's three steps (the first time), else a new chat. */
function Fresh(p: {
  client: IonClient;
  live: ReturnType<typeof useLive>;
  first: boolean;
  here: string | null;
  onSent: (chatId: string) => void;
}) {
  const { client, live } = p;
  if (p.first)
    return (
      <FirstRun
        client={client}
        harnesses={live.harnesses}
        projects={live.projects}
        here={p.here}
        onReload={live.refreshHarnesses}
        onSent={p.onSent}
      />
    );
  return (
    <NewChat
      // Moving to another project in the sidebar starts the box there again.
      key={p.here ?? "all"}
      client={client}
      projects={live.projects}
      here={p.here}
      harnesses={live.harnesses}
      onBrainOpen={live.refreshHarnesses}
      onSent={p.onSent}
    />
  );
}

/**
 * Whether this is a first run (Plan 21: no projects and no chats), asked once when the screen opens and kept until
 * your first message: adding a folder on the way doesn't end it.
 */
function useFirstRun(client: IonClient, onEnd: () => void): [boolean, () => void, (() => void) | null] {
  const [first, setFirst] = useState(false);
  // A first run ended in this window: its chat may say what ion remembers (never for someone upgrading).
  const [started, setStarted] = useState(false);
  useEffect(() => {
    void client.call("start.status", {}).then(
      (s) => setFirst(s?.firstRun === true),
      () => {},
    );
  }, [client]);
  // Your first message ends it; the folder you added shows in the sidebar.
  const end = () => {
    if (!first) return;
    setFirst(false);
    setStarted(true);
    onEnd();
  };
  const seen = useCallback(() => setStarted(false), []);
  return [first, end, started ? seen : null];
}

/** The Chats screen: the sidebar, and the open chat or a new one (the first run's three steps, the first time). */
export function Chats({
  client,
  openId,
  setOpenId,
  onContext,
}: {
  onContext?: (id: string) => void;
  client: IonClient;
  /** The open chat, kept by the window so it stays open across a reconnect. */
  openId: string | null;
  setOpenId: (id: string | null) => void;
}) {
  const live = useLive(client);
  const panel = usePanel();
  const [first, endFirst, started] = useFirstRun(client, live.refreshProjects);

  // The project the sidebar shows: a new chat starts there (the user, 2026-11-29).
  const [here, setHere] = useState<string | null>(null);
  const chat = live.chats.find((c) => c.chatId === openId);
  const target = chat?.projectId ?? here;
  useEffect(() => onContext?.(target && target !== "default" ? target : "chief"), [target, onContext]);
  const sent = (chatId: string) => {
    endFirst();
    setOpenId(chatId);
  };
  return (
    <>
      <aside className="side" aria-label="Chats">
        <Resizer name="--side-w" label="Sidebar width" initial={256} min={200} max={440} edge="right" />
        <Sidebar
          {...{ chats: live.chats, needs: live.needs, projects: live.projects, ions: live.ions }}
          {...{ open: openId, onOpen: setOpenId, project: here, onProject: setHere }}
          {...sidebarActions(client, { id: openId, set: setOpenId }, live.refreshProjects)}
        />
      </aside>
      {chat ? (
        <OpenChat
          key={chat.chatId}
          client={client}
          chat={chat}
          harnesses={live.harnesses}
          onBrainOpen={live.refreshHarnesses}
          panel={panel}
          only={started}
        />
      ) : (
        <main className="chat">
          <Fresh client={client} live={live} first={first} here={here} onSent={sent} />
        </main>
      )}
    </>
  );
}
