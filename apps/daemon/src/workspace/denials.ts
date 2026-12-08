import { type ChildProcess, spawn } from "node:child_process";
import { type Backoff, backoff, type Random } from "@ion/adapter-kit";

/**
 * What ion's sandbox refused, as macOS's kernel logged it (the user, 2026-11-29: learned from the OS, never from the
 * blocked program's text): the process, the operation (`file-write-create`, `mach-lookup`, `network-outbound`…), what
 * it was on, and ion's tag from the deny rule's message (docs/research/sandbox-denials.md).
 */
export type Denial = { tag: string; process: string; op: string; target: string };

/** The kernel's line: `Sandbox: bash(52017) deny(1) file-write-create /Users/x/a.txt` (or N duplicate reports of it). */
const LINE = /^(?:\d+ duplicate reports? for )?Sandbox: (.+?)\(\d+\) deny\(\d+\) (\S+)(?: (.*))?$/;
const TAG = /^ion:([A-Za-z0-9_-]{1,64})$/;

/** One logged denial, read: null when it isn't a Sandbox deny carrying ion's tag. */
export function parseDenial(message: string): Denial | null {
  const lines = message.split("\n").map((l) => l.trim());
  const m = LINE.exec(lines[0] ?? "");
  const tag = lines
    .slice(1)
    .map((l) => TAG.exec(l)?.[1])
    .find(Boolean);
  if (!m || !tag) return null;
  return { tag, process: m[1] ?? "", op: m[2] ?? "", target: m[3] ?? "" };
}

/** Who hears a tag's denials, and how to stop hearing them. */
export type DenialSource = { watch(tag: string, fn: (d: Denial) => void): () => void };

/**
 * Only the kernel's own Sandbox entries carrying one of ion's tags: a program can log under its own name, never the
 * kernel's.
 */
const PREDICATE = 'process == "kernel" AND sender == "Sandbox" AND eventMessage CONTAINS "ion:"';

type Spawn = (command: string, args: string[]) => ChildProcess;

/**
 * The stream under a watcher that ends it once ion is gone, however ion ended (found 2026-11-29: a test daemon killed
 * outright left its `log stream` running for good). Its own process group, so stopping it stops both. Each argument is
 * its own word to the shell (never text in its script).
 */
const WATCH =
  'p=$1; shift; "$@" & c=$!; trap \'kill "$c" 2>/dev/null; wait "$c"; exit\' TERM; while kill -0 "$p" 2>/dev/null; do sleep 1; done; kill "$c" 2>/dev/null; wait "$c"';
const watched: Spawn = (command, args) =>
  spawn("/bin/sh", ["-c", WATCH, "sh", String(process.pid), command, ...args], {
    stdio: ["ignore", "pipe", "ignore"],
    detached: true,
  });

type ReaderOpts = {
  spawn?: Spawn;
  command?: string;
  args?: string[];
  /** The first wait before starting again (1 s); it doubles, at random up to, 5 minutes at most. */
  restartMs?: number;
  random?: Random;
  /** Where the one "gave up for a while" line goes (the daemon's log). */
  log?: (line: string) => void;
};

/** Quick failures in a row before giving up for a while, how long that is, and how long a stream must run to count as fine. */
const QUICK_FAILURES = 5;
const GIVE_UP_MS = 30 * 60_000;
const RAN_FINE_MS = 5 * 60_000;

/**
 * ion's one reader of its sandbox's denials (macOS): a `log stream` of the kernel's Sandbox entries that carry ion's
 * tag, started with ion and kept going. One that stops is started again after a wait that doubles with jitter (1 s
 * up to 5 minutes); 5 quick failures in a row give up for half an hour with one log line (the user, 2026-11-30:
 * bounded retries with backoff and jitter); a stream that ran 5 minutes starts over from the short wait. Each denial
 * goes to whoever watches its tag. `ready` resolves once the stream is reading.
 */
export class DenialReader implements DenialSource {
  private readonly watchers = new Map<string, Set<(d: Denial) => void>>();
  private child: ChildProcess | null = null;
  private closing: Promise<void> | undefined;
  private stopped = false;
  private buf = "";
  private onReady: (() => void) | null = null;
  ready: Promise<void> = Promise.resolve();
  private readonly restarts: Backoff;

  private readonly o: ReaderOpts;

  constructor(o: ReaderOpts = {}) {
    this.o = o;
    this.restarts = backoff({
      baseMs: o.restartMs ?? 1000,
      capMs: 5 * 60_000,
      maxFailures: QUICK_FAILURES,
      giveUpMs: GIVE_UP_MS,
      ...(o.random ? { random: o.random } : {}),
    });
  }

  /** Starts reading (once). */
  start(): this {
    if (this.child || this.stopped) return this;
    this.ready = new Promise((r) => {
      this.onReady = r;
    });
    const command = this.o.command ?? "/usr/bin/log";
    const args = this.o.args ?? ["stream", "--style", "ndjson", "--predicate", PREDICATE];
    const child = (this.o.spawn ?? watched)(command, args);
    const began = Date.now();
    this.child = child;
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => this.read(d));
    const again = () => {
      if (this.child !== child) return;
      this.child = null;
      this.onReady?.();
      if (this.stopped) return;
      if (Date.now() - began >= RAN_FINE_MS) this.restarts.succeeded();
      const wait = this.restarts.failed();
      if (this.restarts.gaveUp)
        (this.o.log ?? console.warn)(
          `sandbox denials: the system log reader stopped ${QUICK_FAILURES} times; trying again in ${Math.round(wait / 60_000)} min`,
        );
      setTimeout(() => this.start(), wait).unref();
    };
    child.on("exit", again);
    child.on("error", again);
    return this;
  }

  private read(chunk: string): void {
    this.buf += chunk;
    for (let i = this.buf.indexOf("\n"); i >= 0; i = this.buf.indexOf("\n")) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      this.line(line);
    }
    // A line that never ends isn't kept growing.
    if (this.buf.length > 1_000_000) this.buf = "";
  }

  private line(line: string): void {
    if (!line.startsWith("{")) {
      // `log stream` says what it filters on first; entries flow a moment after (a denial right then was missed once).
      const ready = this.onReady;
      this.onReady = null;
      if (ready) setTimeout(ready, 300).unref();
      return;
    }
    let message: unknown;
    try {
      message = (JSON.parse(line) as { eventMessage?: unknown }).eventMessage;
    } catch {
      return;
    }
    const d = typeof message === "string" ? parseDenial(message) : null;
    if (!d) return;
    for (const fn of this.watchers.get(d.tag) ?? []) fn(d);
  }

  watch(tag: string, fn: (d: Denial) => void): () => void {
    const set = this.watchers.get(tag) ?? new Set();
    set.add(fn);
    this.watchers.set(tag, set);
    return () => {
      set.delete(fn);
      if (!set.size && this.watchers.get(tag) === set) this.watchers.delete(tag);
    };
  }

  /** ion stops: the stream goes (its watcher and the stream, as one process group). */
  stop = (): Promise<void> => {
    process.off("exit", this.stop);
    this.stopped = true;
    const child = this.child;
    this.child = null;
    this.closing ??= child?.pid ? this.closeStream(child) : Promise.resolve();
    return this.closing;
  };

  private closeStream(child: ChildProcess): Promise<void> {
    return new Promise((resolve) => {
      const hard = setTimeout(() => this.signalStream(child, "SIGKILL"), 1000);
      child.once("exit", () => {
        clearTimeout(hard);
        resolve();
      });
      this.signalStream(child, "SIGTERM");
    });
  }

  private signalStream(child: ChildProcess, signal: NodeJS.Signals): void {
    try {
      if (child.pid && !this.o.spawn) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch {
      // Gone already.
    }
  }
}

/** The reader where the OS reports ion's denials (macOS, sandboxed with Seatbelt); none elsewhere. */
export function denialReader(kind: string): DenialReader | undefined {
  if (process.platform !== "darwin" || kind !== "seatbelt") return undefined;
  const r = new DenialReader().start();
  // Its `log stream` never outlives ion.
  process.once("exit", r.stop);
  return r;
}
