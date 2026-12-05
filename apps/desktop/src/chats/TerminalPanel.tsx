import { invoke } from "@tauri-apps/api/core";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import "@xterm/xterm/css/xterm.css";

type Shell = { id: number; view: Terminal };

function theme(node: HTMLElement): ITheme {
  const style = window.getComputedStyle(node);
  return {
    background: style.getPropertyValue("--win").trim(),
    foreground: style.getPropertyValue("--ink").trim(),
    cursor: style.getPropertyValue("--accent").trim(),
  };
}

const close = async (id: number) => invoke("terminal_close", { id }).catch(() => {});
const resize = (id: number, rows: number, cols: number) => invoke("terminal_resize", { id, rows, cols });

// Read the next native batch only after xterm renders the previous one.
async function read(shell: Shell, alive: () => boolean) {
  while (alive()) {
    const bytes = await invoke<number[] | null>("terminal_read", { id: shell.id });
    if (!alive() || bytes === null) return;
    if (bytes.length) await new Promise<void>((done) => shell.view.write(Uint8Array.from(bytes), done));
  }
}

function fitIn(node: HTMLElement, addon: FitAddon) {
  if (node.clientHeight > 0 && node.clientWidth > 0) addon.fit();
}

function bindInput(view: Terminal, session: () => number | null, fail: () => void) {
  let pending = Promise.resolve();
  return view.onData((text) => {
    const id = session();
    if (id === null) return;
    pending = pending
      .then(async () => {
        for (const chunk of text.match(/[\s\S]{1,16000}/gu) ?? []) {
          if (session() !== id) return;
          await invoke("terminal_write", { id, text: chunk });
        }
      })
      .catch(fail);
  });
}

type State = "starting" | "running" | "closed" | "failed";

function openView(node: HTMLElement) {
  const view = new Terminal({
    cursorBlink: true,
    fontFamily: '"JetBrains Mono", monospace',
    fontSize: 13,
    scrollback: 2000,
    theme: theme(node),
  });
  const addon = new FitAddon();
  view.loadAddon(addon);
  view.open(node);
  fitIn(node, addon);
  return { view, addon };
}

function mount(node: HTMLElement, chatId: string, setState: (state: State) => void) {
  const { view, addon } = openView(node);
  let active = true;
  let id: number | null = null;
  const stop = (state: State) => {
    if (!active) return;
    setState(state);
    if (id !== null) void close(id);
    id = null;
  };
  const changed = view.onResize(({ rows, cols }) => {
    if (id !== null) void resize(id, rows, cols).catch(() => stop("failed"));
  });
  const input = bindInput(
    view,
    () => id,
    () => stop("failed"),
  );
  const observer = new ResizeObserver(() => fitIn(node, addon));
  observer.observe(node);
  void invoke<number>("terminal_start", { chatId, rows: view.rows, cols: view.cols })
    .then(async (opened) => {
      if (!active) return close(opened);
      id = opened;
      setState("running");
      if (node.clientHeight > 0) view.focus();
      await resize(id, view.rows, view.cols);
      await read({ id, view }, () => active && id === opened);
      if (id === opened) stop("closed");
    })
    .catch(() => stop("failed"));
  return () => {
    active = false;
    if (id !== null) void close(id);
    id = null;
    observer.disconnect();
    input.dispose();
    changed.dispose();
    view.dispose();
  };
}

export function TerminalPanel({ chatId }: { chatId: string }) {
  const node = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>("starting");
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (!node.current) return;
    setState("starting");
    return mount(node.current, chatId, setState);
  }, [chatId, run]);
  const ended = state === "closed" || state === "failed";
  return (
    <div className="worktree-terminal" role="region" aria-label="Terminal">
      {state === "starting" && <div role="status">Starting Terminal…</div>}
      <div ref={node} className="worktree-terminal-screen" />
      {ended && (
        <div className="worktree-terminal-message">
          <span role={state === "failed" ? "alert" : "status"}>
            {state === "failed" ? "Couldn't use Terminal" : "Terminal closed"}
          </span>
          <button type="button" className="lnk" onClick={() => setRun((n) => n + 1)}>
            Start again
          </button>
        </div>
      )}
    </div>
  );
}
