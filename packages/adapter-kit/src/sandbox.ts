import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { whichOnPath } from "./system.js";

/**
 * What a run's sandbox keeps away and lets through (the user, 2026-11-21: agents run in the OS sandbox, away from
 * ion's own files). A path in `read` or `write` lies inside a denied folder (the run's own there); `noWrite` holds
 * anywhere.
 */
export type SandboxPaths = {
  /** No reads or writes under these: ion's data, config and cache folders (daemon.json, mcp.json, the vault…). */
  deny: string[];
  /** Read (and run) only, inside a denied folder: the run's skills plugin, ion's `ion` launcher. */
  read: string[];
  /** Read and write, inside a denied folder: the run's worktree, a server's own folder. */
  write: string[];
  /** No writes under these, wherever they are: the agent's own config (nothing persists from a run). */
  noWrite: string[];
  /** Nothing written anywhere (`write` is ignored): ion's own reads of a chat's worktree (re-review, 2026-11-28). */
  readOnly?: boolean;
  /** No network at all, this computer's own ports included: a plugin's hook its part isn't allowed it (Plan 24). */
  noNetwork?: boolean;
  /**
   * Writes only in `write` (and the terminal's devices), nowhere else: a hook in a chat's worktree, which may run code
   * the agent planted there (automated scan, 2026-11-28).
   */
  writeOnly?: boolean;
  /**
   * LaunchServices' lookup allowed, which a browser needs to start (Chrome aborts without it): a local server you let
   * have a looser sandbox (security review, 2026-11-29). Starting apps (lsd) and Apple Events stay refused.
   */
  launchServices?: boolean;
  /**
   * ion's tag for this start (the user, 2026-11-29: ion learns what its sandbox blocked from the OS): every deny
   * carries `ion:<tag>`, which the kernel logs with each denial (docs/research/sandbox-denials.md). Seatbelt only.
   */
  tag?: string;
  /** Exactly what you allowed after a block, added after every deny (never ion's folders; Seatbelt only). */
  allow?: SandboxAllow[];
};

/**
 * One thing you allowed after ion's sandbox blocked it: a write or a read of one path, one macOS service, starting
 * one program. Never the network (see `allowRules`).
 */
export type SandboxAllow = { op: "write" | "read" | "mach" | "exec"; target: string };

/** How this computer sandboxes: macOS's Seatbelt (`sandbox-exec`), Linux's bubblewrap, or not at all. */
export type SandboxKind = "seatbelt" | "bwrap" | "none";

/**
 * A run's sandbox: how, its paths, and ion's data folder (where its Seatbelt rules file is kept, in a folder every
 * run is denied). Absent from a start: the run isn't sandboxed.
 */
export type RunSandbox = { kind: SandboxKind; paths: SandboxPaths; dataDir: string };

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/**
 * The path and, when different, its real path (links followed as far as the path exists: /tmp is /private/tmp), in the
 * letter case the disk has (re-review, 2026-11-28, N8: the JS realpath keeps the case it is given).
 */
export function realForms(p: string): string[] {
  const abs = resolve(p);
  const rest: string[] = [];
  for (let head = abs; ; head = dirname(head)) {
    try {
      const real = join(realpathSync.native(head), ...rest);
      return real === abs ? [abs] : [abs, real];
    } catch {
      if (dirname(head) === head) return [abs];
      rest.unshift(basename(head));
    }
  }
}

/**
 * A path the sandbox's rules can hold (CodeQL, PR #25, 2026-11-22): one with a NUL, a newline or a carriage return is
 * refused outright, never escaped (it could end a rule and start another).
 */
function checked(p: string): string {
  if (/[\0\n\r]/.test(p))
    throw new Error(`ion: a sandbox path can't hold a NUL or a line break: ${JSON.stringify(p)}`);
  return p;
}

const allForms = (ps: string[]) => [...new Set(ps.map(checked).flatMap(realForms).map(checked))];

/**
 * One path a run is let through to, with its real path; null when it is, holds, or leads (through a link) to one of
 * ion's denied folders. Inside a denied folder (the run's worktree) a path is let through only as its own real path:
 * no link below the denied folder (security re-review, 2026-11-28: a worktree root swapped for a link to another
 * chat's worktree, or to config.toml, was let through with its target).
 */
function letOne(p: string, deny: string[]): string[] | null {
  const forms = realForms(checked(p)).map(checked);
  const abs = forms[0]!;
  const real = forms.at(-1)!;
  if (forms.some((f) => deny.some((d) => inside(d, f)))) return null;
  const under = deny.find((d) => inside(abs, d));
  if (!under) return deny.some((d) => inside(real, d)) ? null : forms;
  const expected = join(realForms(under).at(-1)!, relative(under, abs));
  return expected === real ? forms : null;
}

/** The paths a run is let through to (read or write), each with its real path; see `letOne`. */
function letThrough(ps: string[], deny: string[]): string[] {
  return [...new Set(ps.flatMap((p) => letOne(p, deny) ?? []))];
}

/**
 * A run's paths as every sandbox takes them: ion's folders and the agent's config with their real paths, the run's
 * own paths after `letOne` (for a sandbox ion doesn't build itself: Codex's own; security re-review 2, 2026-11-28).
 */
export function pathsLetThrough(p: SandboxPaths): Pick<SandboxPaths, "deny" | "read" | "write" | "noWrite"> {
  const deny = allForms(p.deny);
  return {
    deny,
    read: letThrough(p.read, deny),
    write: p.readOnly ? [] : letThrough(p.write, deny),
    noWrite: allForms(p.noWrite),
  };
}

/** Every folder above `p`, nearest first, up to the root. */
function ancestors(p: string): string[] {
  const out: string[] = [];
  for (let d = dirname(p); ; d = dirname(d)) {
    out.push(d);
    if (dirname(d) === d) return out;
  }
}

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith("/") ? dir : `${dir}/`);

/** The terminal's devices a process may write wherever it runs. */
const DEVICES = ["/dev/null", "/dev/zero", "/dev/tty", "/dev/stdout", "/dev/stderr", "/dev/dtracehelper"];

/** A path as a Seatbelt string. */
const sbString = (p: string) => `"${p.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
const subpaths = (ps: string[]) => ps.map((p) => `(subpath ${sbString(p)})`).join(" ");
const literals = (ps: string[]) => ps.map((p) => `(literal ${sbString(p)})`).join(" ");

/**
 * What would run a program outside the sandbox (task review, 2026-11-21: `open -g Probe.app` started an app through
 * LaunchServices, which copied daemon.json): LaunchServices' services, and Apple Events to other apps. node, git,
 * curl, python and the agents themselves don't need them.
 */
const outsideRules = (p: SandboxPaths, m: string) => [
  `(deny mach-lookup ${p.launchServices ? "" : '(global-name "com.apple.coreservices.launchservicesd") '}(global-name-prefix "com.apple.lsd.") (global-name "com.apple.coreservices.quarantine-resolver")${m})`,
  `(deny appleevent-send${m})`,
];

/**
 * The one macOS service ever allowed after a block (commit security review, 2026-11-29): LaunchServices' lookup, which
 * a browser needs to start; app starts (lsd), the quarantine resolver and Apple Events stay refused, written again
 * after it. Every other service (securityd, tccd, launchd's own, pasteboard…) is never allowed: ion's profile denies
 * none of them, and a list of what to refuse would miss one (docs/research/sandbox-denials.md).
 */
export const ALLOWED_SERVICES: readonly string[] = ["com.apple.coreservices.launchservicesd"];

/** The deny's message for a tag (letters, digits, `-` and `_` only: it's written into the rules). */
function messageOf(tag: string | undefined): string {
  if (tag === undefined) return "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(tag))
    throw new Error(`ion: a sandbox tag is letters and digits: ${JSON.stringify(tag)}`);
  return ` (with message "ion:${tag}")`;
}

/**
 * The rules for what you allowed (the user, 2026-11-29: exactly what was blocked, nothing more), after every deny: a
 * path only when neither it nor its real path is in, holds, or is above one of ion's folders or an agent's config
 * folder (one above could be moved away); LaunchServices' lookup only; never the network (Seatbelt can't name a host,
 * and the log hides it: a port rule would reach any host); nothing in a read-only sandbox. `mine`: the rules for what
 * you allowed outside the agents' config; `theirs`: the exact files you allowed inside it, written after it's denied
 * again (commit security review, 2026-11-29).
 */
function allowRules(
  p: SandboxPaths,
  deny: string[],
  noWrite: string[],
): { mine: string[]; theirs: string[] } {
  const mine = new Set<string>();
  const theirs = new Set<string>();
  for (const a of p.readOnly ? [] : (p.allow ?? [])) {
    const r = ruleOf(a, deny, noWrite);
    if (r) (r.theirs ? theirs : mine).add(r.rule);
  }
  return { mine: [...mine], theirs: [...theirs] };
}

const FILE_OPS: Record<string, string> = { write: "file-write*", read: "file-read*", exec: "process-exec*" };

/** One allow's rule (`theirs`: a file in an agent's config), or null when it's never allowed. */
function ruleOf(a: SandboxAllow, deny: string[], noWrite: string[]): { rule: string; theirs?: true } | null {
  if (a.op === "mach")
    return ALLOWED_SERVICES.includes(a.target)
      ? { rule: `(allow mach-lookup (global-name ${sbString(a.target)}))` }
      : null;
  const op = FILE_OPS[a.op];
  if (!op || !a.target.startsWith("/")) return null;
  const forms = allForms([a.target]);
  const ok = (f: string) =>
    !deny.some((d) => inside(f, d) || inside(d, f)) && !noWrite.some((n) => n !== f && inside(n, f));
  if (!forms.every(ok)) return null;
  const rule = `(allow ${op} ${literals(forms)})`;
  return forms.some((f) => noWrite.some((n) => inside(f, n))) ? { rule, theirs: true } : { rule };
}

/**
 * What you allowed, then the agents' config and what starts apps refused again (they always win), then the exact files
 * you allowed in an agent's config.
 */
function allowedLast(p: SandboxPaths, deny: string[], noWrite: string[], m: string): string[] {
  const { mine, theirs } = allowRules(p, deny, noWrite);
  if (!mine.length) return theirs;
  const launchServices = p.launchServices || mine.some((l) => l.includes("mach-lookup"));
  const again = noWrite.length ? [`(deny file-write* ${subpaths(noWrite)}${m})`] : [];
  return [...mine, ...outsideRules({ ...p, launchServices }, m), ...again, ...theirs];
}

/**
 * The Seatbelt profile for a run: everything as it is (`allow default`: network, the agent's login, the project),
 * except ion's folders, which can't be read or written; the folders above them can't be renamed or removed (moving
 * one would carry ion's files out from under the rule); the folders that hold the run's own paths can be looked at,
 * not listed; then the run's own paths; then the agent's config, which can't be written. Later rules win.
 */
export function seatbeltProfile(p: SandboxPaths): string {
  const deny = allForms(p.deny);
  const read = letThrough(p.read, deny);
  const write = p.readOnly ? [] : letThrough(p.write, deny);
  const noWrite = allForms(p.noWrite);
  // The folders above ion's and above the agent's config can't be renamed or removed (moving one would carry what's
  // inside out from under its rule); a side effect: a run can't rename, remove or chmod them either.
  const kept = [...deny, ...noWrite];
  const above = [...new Set(kept.flatMap(ancestors))].filter((a) => !deny.some((d) => inside(a, d)));
  const between = [...new Set([...read, ...write].flatMap(ancestors))].filter((a) =>
    deny.some((d) => inside(a, d)),
  );
  const m = messageOf(p.tag);
  const lines = ["(version 1)", "(allow default)", ...outsideRules(p, m)];
  if (deny.length) lines.push(`(deny file-read* file-write* ${subpaths(deny)}${m})`);
  if (above.length) lines.push(`(deny file-write* ${literals(above)}${m})`);
  if (between.length) lines.push(`(allow file-read-metadata ${literals(between)})`);
  if (read.length) lines.push(`(allow file-read* ${subpaths(read)})`);
  if (write.length) lines.push(`(allow file-read* file-write* ${subpaths(write)})`);
  if (noWrite.length) lines.push(`(deny file-write* ${subpaths(noWrite)}${m})`);
  lines.push(...writeLimits(p, write, noWrite, m));
  if (p.noNetwork) lines.push(`(deny network*${m})`);
  lines.push(...allowedLast(p, deny, noWrite, m));
  return `${lines.join("\n")}\n`;
}

/** A read-only or write-only profile's last rules: no writes anywhere, then back only what it may write. */
function writeLimits(p: SandboxPaths, write: string[], noWrite: string[], m: string): string[] {
  if (p.readOnly)
    return [`(deny file-write* (subpath "/")${m})`, '(allow file-write* (literal "/dev/null"))'];
  if (!p.writeOnly) return [];
  return [
    `(deny file-write* (subpath "/")${m})`,
    `(allow file-write* ${literals(DEVICES)} (subpath "/dev/fd"))`,
    ...(write.length ? [`(allow file-write* ${subpaths(write)})`] : []),
    ...(noWrite.length ? [`(deny file-write* ${subpaths(noWrite)}${m})`] : []),
  ];
}

/**
 * bubblewrap's arguments for a run (before the command): the whole filesystem as it is, ion's directories and
 * files masked, the run's own paths bound back (read-only or writable), the agent's config read-only. Not `--ro-bind /
 * /`: a read-only root would stop agents writing their own sessions, caches and temp files, which stay as they are.
 * Its own process list (`--unshare-pid`, a fresh /proc): `/proc/<ion's pid>/root` would reach the real folders.
 * Its own session (no TIOCSTI into the terminal), its own /dev/shm, and no D-Bus session socket (task review,
 * 2026-11-21).
 */
export function bwrapArgs(p: SandboxPaths, env: NodeJS.ProcessEnv = process.env): string[] {
  const args = [
    ...["--die-with-parent", "--new-session", "--unshare-pid"],
    ...[p.readOnly || p.writeOnly ? "--ro-bind" : "--bind", "/", "/"],
    ...["--dev", "/dev", "--proc", "/proc", "--tmpfs", "/dev/shm"],
    ...(p.noNetwork ? ["--unshare-net"] : []),
  ];
  // Each path is its own argument (no shell reads them); one with a NUL or a line break is refused (CodeQL, PR #25).
  const mask = env.XDG_RUNTIME_DIR ? [join(env.XDG_RUNTIME_DIR, "bus"), ...p.deny] : p.deny;
  const deny = allForms(p.deny);
  for (const d of new Set(mask.map((path) => checked(realForms(checked(path)).at(-1)!))))
    args.push(...bwrapMask(d));
  for (const r of letThrough(p.read, deny)) args.push("--ro-bind-try", r, r);
  for (const w of p.readOnly ? [] : letThrough(p.write, deny)) args.push("--bind-try", w, w);
  for (const n of allForms(p.noWrite)) args.push("--ro-bind-try", n, n);
  return args;
}

/** Mount only at the resolved path: an existing file or socket can't take a directory mount. */
function bwrapMask(path: string): string[] {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry?.isSymbolicLink()) throw new Error(`ion: can't mask an unresolved sandbox path: ${path}`);
  return !entry || entry.isDirectory() ? ["--tmpfs", path] : ["--ro-bind", "/dev/null", path];
}

/** The rules files this process wrote, removed when it ends. */
const written = new Set<string>();

/** Removes the rules files this process wrote (when it ends; a started sandbox has read its own already). */
export function removeProfiles(): void {
  for (const f of written) rmSync(f, { force: true });
  written.clear();
}
process.on("exit", removeProfiles);

/**
 * Writes a run's Seatbelt rules to a file and returns its path (CodeQL, PR #25, 2026-11-22: the rules were text on
 * sandbox-exec's command line, built from paths taken from the environment). The file is `<data>/sandbox/<sha256>.sb`:
 * a fixed folder of ion's data folder, which every run is denied, named by its content; written 0600 to a fresh name
 * (O_CREAT|O_EXCL|O_NOFOLLOW) and moved into place, so a link or a file planted there is never written through.
 */
function profileFile(sb: RunSandbox): string {
  const profile = seatbeltProfile(sb.paths);
  const dir = join(checked(resolve(sb.dataDir)), "sandbox");
  if (!allForms(sb.paths.deny).some((d) => realForms(dir).some((f) => inside(f, d))))
    throw new Error("ion: the sandbox's rules file would be within a run's reach");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new Error(`ion: not a folder: ${dir}`);
  chmodSync(dir, 0o700);
  const file = join(dir, `${createHash("sha256").update(profile).digest("hex")}.sb`);
  const fresh = `${file}.${randomBytes(8).toString("hex")}`;
  rmSync(fresh, { force: true });
  const fd = openSync(
    fresh,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    writeSync(fd, profile);
  } finally {
    closeSync(fd);
  }
  renameSync(fresh, file);
  written.add(file);
  return file;
}

/** A command as the sandbox runs it (unchanged with no sandbox): every process it starts stays inside. */
export function sandboxed(
  sb: RunSandbox | undefined,
  command: string,
  args: string[],
): { command: string; args: string[] } {
  if (!sb || sb.kind === "none") return { command, args };
  if (sb.kind === "seatbelt")
    return { command: SANDBOX_EXEC, args: ["-f", profileFile(sb), command, ...args] };
  return { command: "bwrap", args: [...bwrapArgs(sb.paths), "--", command, ...args] };
}

/** Adds paths to a run's sandbox (an agent's own: its config folder, ion's folder for it). */
export function withPaths(sb: RunSandbox | undefined, more: Partial<SandboxPaths>): RunSandbox | undefined {
  if (!sb) return sb;
  const add = (k: "deny" | "read" | "write" | "noWrite") => [...sb.paths[k], ...(more[k] ?? [])];
  return {
    kind: sb.kind,
    paths: {
      ...{ deny: add("deny"), read: add("read"), write: add("write"), noWrite: add("noWrite") },
      ...(sb.paths.readOnly ? { readOnly: true } : {}),
      ...(sb.paths.noNetwork ? { noNetwork: true } : {}),
      ...(sb.paths.writeOnly ? { writeOnly: true } : {}),
      ...(sb.paths.launchServices ? { launchServices: true } : {}),
      ...(sb.paths.tag ? { tag: sb.paths.tag } : {}),
      ...(sb.paths.allow?.length ? { allow: sb.paths.allow } : {}),
    },
    dataDir: sb.dataDir,
  };
}

/** Whether a trial command runs: the sandbox works here (it doesn't inside another sandbox, as macOS refuses). */
function works(file: string, args: string[]): boolean {
  try {
    execFileSync(file, args, { stdio: "ignore", timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

let known: SandboxKind | undefined;

/**
 * How this computer sandboxes runs, tried once: Seatbelt on macOS; bubblewrap on Linux (Landlock grants access by
 * folder and can't take one back under the home it allows, so it can't keep ion's folders away: docs/research/
 * sandbox.md). "none" where neither runs (missing, or ion itself already in a sandbox).
 */
export function sandboxKind(): SandboxKind {
  if (known) return known;
  if (process.platform === "darwin")
    known = works(SANDBOX_EXEC, ["-p", "(version 1)(allow default)", "/usr/bin/true"]) ? "seatbelt" : "none";
  else if (process.platform === "linux") {
    const bwrap = whichOnPath("bwrap");
    // Tried with the flags a run gets (task review, 2026-11-21): a kernel without user namespaces fails here.
    const empty = { deny: [], read: [], write: [], noWrite: [] };
    known = bwrap && works(bwrap, [...bwrapArgs(empty), "--", "true"]) ? "bwrap" : "none";
  } else known = "none";
  return known;
}
