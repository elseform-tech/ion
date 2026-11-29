import { spawn } from "node:child_process";
import { isStandardEnv, type RunSandbox, sandboxed } from "@ion/adapter-kit";

/** How much of a hook's output is kept (its last characters): shown as its last result. */
export const TAIL = 2000;
/** How much of its stderr is kept from the start (a refusal's reason is cut shorter still). */
const ERR_HEAD = 4000;
/** How much of its stdout is kept from the start (a plugin's hook answers in JSON there). */
const OUT_HEAD = 64 * 1024;

export type HookRun = {
  run: string;
  stdin: string;
  env: Record<string, string>;
  cwd: string;
  limitMs: number;
  /** Where its process group is kept while it runs (so ion can stop it). */
  live?: Set<number>;
  /** The OS sandbox it runs in (hooks/reach.ts). */
  sandbox?: RunSandbox;
};
/** `code` null: it was stopped (its time limit) or couldn't start. */
export type HookResult = {
  code: number | null;
  ms: number;
  tail: string;
  stderr: string;
  /** The start of its stdout, apart from stderr. */
  stdout: string;
  /** Its stdout went past what's kept (`stdout` is cut). */
  stdoutCut?: boolean;
  /** What it started wasn't confirmed gone after a second: its temp folder is only moved aside. */
  lingering?: true;
  timedOut: boolean;
};

/**
 * A hook's environment: the variables any command needs to run (its PATH, home, user, shell, locale, temp folder,
 * proxy), which ion (`ION_HOME`, so `ion` in a hook reaches this daemon) and which event it runs on, for which
 * project and chat (and the chat's worktree, `ION_WORKTREE`). The chat is `ION_EVENT_CHAT`, never `ION_CHAT` (a chat agent's marker: `ion` would refuse to
 * run). Nothing else of ion's: no key, no run's address.
 */
export function hookEnv(
  ion: { event: string; project?: string; chat?: string; worktree?: string },
  base: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const std = Object.entries(base).filter(
    (e): e is [string, string] => e[1] !== undefined && isStandardEnv(e[0]) && !e[0].startsWith("__CF_"),
  );
  return {
    ...Object.fromEntries(std),
    ...(base.ION_HOME ? { ION_HOME: base.ION_HOME } : {}),
    ION_EVENT: ion.event,
    ...(ion.project ? { ION_PROJECT: ion.project } : {}),
    ...(ion.chat ? { ION_EVENT_CHAT: ion.chat } : {}),
    ...(ion.worktree ? { ION_WORKTREE: ion.worktree } : {}),
  };
}

/** Stops the hook and everything it started (its own process group). */
function stopGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/** Whether no process of the group is left, checked `tries` times 20 ms apart (a second by default). */
export async function groupGone(pid: number | undefined, tries = 50): Promise<boolean> {
  if (!pid) return true;
  for (let i = 0; i < tries; i++) {
    try {
      process.kill(-pid, 0);
    } catch {
      return true;
    }
    await new Promise((ok) => setTimeout(ok, 20));
  }
  return false;
}

/** After a hook's group was stopped: whether it's gone; if not, it's kept with the live hooks and killed again. */
async function stoppedFor(pid: number | undefined, live: Set<number> | undefined): Promise<boolean> {
  const gone = await groupGone(pid);
  if (!gone && pid) {
    live?.add(pid);
    stopGroup(pid);
  }
  return gone;
}

/** Stops every hook still running, with all each started. */
export function stopHooks(live: Set<number>): void {
  for (const pid of live) stopGroup(pid);
  live.clear();
}

/**
 * Runs a hook's command with /bin/sh -c in its folder, the event on stdin, stopped (with all it started) at its time
 * limit. When it ends, anything it left running in the background is stopped too. Keeps the last 2,000 characters of its output (stdout and stderr as they came) and the start of each.
 */
export function runHook(o: HookRun): Promise<HookResult> {
  const started = Date.now();
  let tail = "";
  let stderr = "";
  let stdout = "";
  let stdoutCut = false;
  return new Promise((resolve) => {
    // The command is exactly your hook's, as you configured it (a shell line, by design); nothing of ion's or of the
    // environment is added to it: values reach it only through its env (CodeQL, PR #25).
    const sh = sandboxed(o.sandbox, "/bin/sh", ["-c", o.run]);
    const child = spawn(sh.command, sh.args, {
      cwd: o.cwd,
      env: o.env,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let done = false;
    if (child.pid) o.live?.add(child.pid);
    const finish = (code: number | null, timedOut = false) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stopGroup(child.pid);
      if (child.pid) o.live?.delete(child.pid);
      // Once all it started is gone (scan, 2026-11-28: its temp folder went while a child still wrote there).
      // Not confirmed gone: kept with the live hooks (stopped again when ion stops), killed again, said (`lingering`).
      void stoppedFor(child.pid, o.live).then((gone) => {
        const r = { code, ms: Date.now() - started, tail, stderr, stdout, stdoutCut, timedOut };
        resolve(gone ? r : { ...r, lingering: true });
      });
    };
    const timer = setTimeout(() => finish(null, true), o.limitMs);
    const keep = (chunk: Buffer) => {
      tail = (tail + chunk.toString("utf8")).slice(-TAIL);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      keep(chunk);
      const more = stdout + chunk.toString("utf8");
      if (more.length > OUT_HEAD) stdoutCut = true;
      stdout = more.slice(0, OUT_HEAD);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      keep(chunk);
      if (stderr.length < ERR_HEAD) stderr = (stderr + chunk.toString("utf8")).slice(0, ERR_HEAD);
    });
    child.on("error", () => finish(null));
    child.on("close", (code) => finish(code));
    // Something it left running in the background may hold its output open: the hook itself has ended.
    child.on("exit", (code) => setTimeout(() => finish(code), 200).unref());
    // A hook that doesn't read its stdin (or exits first) is fine.
    child.stdin.on("error", () => {});
    child.stdin.end(o.stdin);
  });
}
