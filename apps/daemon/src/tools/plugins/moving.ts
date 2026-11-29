import { lstatSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";

/**
 * A local MCP server that may run another version on its next start (research, 2026-11-28: `npx @playwright/mcp@latest`
 * downloads new code on every start). It fails closed (automated scans, 2026-11-28): a server a known runner starts
 * (npx, pnpm, npm, yarn, bun, uv, uvx, pipx, docker) is moving unless ion can see an exact pin: an npm package at x.y.z,
 * a PyPI one at ==x.y.z, a docker image by its digest, `uv run` locked to a lockfile inside the plugin. Any flag or subcommand ion doesn't know is moving. `name` and `at` (which argument names the package) are
 * there only when ion read them: then it can pin the server at install; else turning it on asks first.
 */
export type Moving = { kind: "npm" | "pypi" | "docker"; name?: string; at?: number };

type Kind = Moving["kind"];
type Args = unknown[];

/** Each runner: its kind, the words of the subcommand that starts a package, and its global flags ion knows. */
type Runner = { kind: Kind; subs: string[][]; plain?: string[]; valued?: string[] };
const RUNNERS: Record<string, Runner> = {
  npx: { kind: "npm", subs: [[]], plain: ["-y", "--yes", "-q", "--quiet", "--silent"] },
  bunx: { kind: "npm", subs: [[]], plain: ["--silent"] },
  pnpx: { kind: "npm", subs: [[]], plain: ["--silent"] },
  pnpm: { kind: "npm", subs: [["dlx"]], plain: ["--silent", "-s"], valued: ["--dir", "-C"] },
  yarn: { kind: "npm", subs: [["dlx"]], plain: ["--silent", "-s"], valued: ["--cwd"] },
  npm: {
    kind: "npm",
    subs: [["exec"], ["x"]],
    plain: ["--silent", "-s", "--yes", "-y"],
    valued: ["--prefix"],
  },
  bun: { kind: "npm", subs: [["x"]], plain: ["--silent"] },
  uvx: { kind: "pypi", subs: [[]], plain: ["-q", "--quiet"] },
  uv: {
    kind: "pypi",
    subs: [["tool", "run"], ["run"]],
    plain: ["-q", "--quiet", "--offline", "--no-progress"],
  },
  pipx: { kind: "pypi", subs: [["run"]], plain: ["-q", "--quiet"] },
  docker: {
    kind: "docker",
    subs: [["run"], ["container", "run"]],
    plain: ["-D", "--debug"],
    valued: ["--context", "-c", "--config", "-H", "--host", "--log-level", "-l"],
  },
};
/** Flags a package runner takes before the package that change nothing about which version runs. */
const PLAIN_FLAGS = new Set(["-y", "--yes", "-q", "--quiet", "--silent"]);
/** docker run's flags ion knows: on their own, or taking the next argument. Any other is moving. */
const DOCKER_PLAIN = new Set([
  "-i",
  "--interactive",
  "-t",
  "--tty",
  "--rm",
  "-d",
  "--detach",
  "--init",
  "--read-only",
]);
const DOCKER_VALUED = new Set([
  ...["-e", "--env", "--env-file", "-v", "--volume", "--mount", "-p", "--publish", "--name", "--network"],
  ...["-w", "--workdir", "-u", "--user", "-l", "--label", "--platform", "--pull", "--memory", "--cpus"],
]);
/** uv run's flags ion knows (`--with` is read on its own). */
const UV_RUN_PLAIN = new Set(["-q", "--quiet", "--locked", "--frozen", "--no-project", "--isolated"]);
const UV_RUN_VALUED = new Set(["--directory", "--project", "--python", "-p"]);
const UV_RUN_WITH = new Set([...UV_RUN_VALUED, "--with", "-w"]);

const NPM = /^((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)(?:@(.+))?$/i;
/** A PyPI spec: only `==x.y.z` names a version (`pkg@1.0`, `pkg>=1` are moving). */
const PYPI = /^([a-z0-9][\w.-]*)(?:==(.+)|[@<>=!~].*)?$/i;
const EXACT = /^\d+\.\d+\.\d+$/;
const DIGEST = /@sha256:[0-9a-f]{64}$/;

/** The command's own name (`/usr/local/bin/npx` → `npx`). */
const base = (c: unknown) => (typeof c === "string" ? (c.split("/").at(-1) ?? "") : "");
const str = (a: unknown): a is string => typeof a === "string";

/** The flag at `i`: its name, its value when it takes one (`--flag=value`, or the next argument), and what follows. */
function flagAt(args: Args, i: number, valued: Set<string>) {
  const a = String(args[i]);
  const eq = a.indexOf("=");
  const name = eq < 0 ? a : a.slice(0, eq);
  if (!valued.has(name)) return { name, next: i + 1 };
  return eq < 0
    ? { name, value: args[i + 1], valueAt: i + 1, next: i + 2 }
    : { name, value: a.slice(eq + 1), next: i + 1 };
}

/** Skips the flags ion knows from `i`: the index after them, or -1 at a flag it doesn't know (moving). */
function skipFlags(args: Args, i: number, plain: Set<string>, valued: Set<string>): number {
  let at = i;
  while (at < args.length) {
    const a = args[at];
    if (!str(a)) return -1;
    if (!a.startsWith("-")) return at;
    const f = flagAt(args, at, valued);
    if (!valued.has(f.name) && !plain.has(a)) return -1;
    at = f.next;
  }
  return at;
}

/** A package spec at `at`: pinned (null) only at an exact version; else moving, with its name when ion read it. */
function specMoving(kind: "npm" | "pypi", spec: unknown, at: number): Moving | null {
  if (!str(spec) || spec.startsWith("-")) return { kind };
  const m = (kind === "npm" ? NPM : PYPI).exec(spec);
  if (!m?.[1]) return { kind };
  if (m[2] && EXACT.test(m[2])) return null;
  return { kind, name: m[1], at };
}

/** `docker run … <image>`: pinned only by its digest (a tag, even x.y.z, can be moved). */
function dockerMoving(args: Args, from: number): Moving | null {
  const i = skipFlags(args, from, DOCKER_PLAIN, DOCKER_VALUED);
  const image = i < 0 ? undefined : args[i];
  if (!str(image)) return { kind: "docker" };
  if (DIGEST.test(image)) return null;
  return { kind: "docker", name: /^(.+?)(?::[\w.-]+)?$/.exec(image)?.[1] ?? image };
}

/** A lockfile in the folder a server names, only when its real place (links followed) is inside the plugin's. */
function lockInPlugin(root: string, project: string): boolean {
  try {
    const real = realpathSync(root);
    const dir = resolve(real, project.replace(/^\$\{?CLAUDE_PLUGIN_ROOT\}?\/?/, ""));
    const lock = realpathSync(join(dir, "uv.lock"));
    return lock.startsWith(`${real}${sep}`) && lstatSync(lock).isFile();
  } catch {
    return false;
  }
}

type UvRun = { locked: boolean; project?: string; withs: Moving[] };

/** `--with <spec>`: a package it adds that isn't exact is moving (one written `--with=…` can't be pinned in place). */
function readWith(run: UvRun, f: ReturnType<typeof flagAt>): true {
  const m = specMoving("pypi", f.value, f.valueAt ?? -1);
  if (m) run.withs.push(f.valueAt === undefined ? { kind: "pypi" } : m);
  return true;
}

/** One `uv run` flag into `run`; false: a flag ion doesn't know. */
function readUvFlag(run: UvRun, a: string, f: ReturnType<typeof flagAt>): boolean {
  if (f.name === "--with" || f.name === "-w") return readWith(run, f);
  if (f.name === "--directory" || f.name === "--project") run.project = str(f.value) ? f.value : undefined;
  if (UV_RUN_VALUED.has(f.name)) return true;
  if (!UV_RUN_PLAIN.has(a)) return false;
  run.locked ||= a === "--locked" || a === "--frozen";
  return true;
}

/** `uv run`'s own arguments, read: an unknown flag makes it null (moving). */
function readUvRun(args: Args, from: number): UvRun | null {
  const run: UvRun = { locked: false, withs: [] };
  let i = from;
  while (i < args.length) {
    const a = args[i];
    if (!str(a)) return null;
    if (!a.startsWith("-")) return run;
    const f = flagAt(args, i, UV_RUN_WITH);
    if (!readUvFlag(run, a, f)) return null;
    i = f.next;
  }
  return run;
}

/**
 * `uv run`: pinned only when locked (`--locked`/`--frozen`) to a lockfile inside the plugin. A script's inline metadata
 * is never trusted (scan, 2026-11-28: tool.uv sources, arrays over lines and links could fool a reading of it).
 */
function uvRunMoving(args: Args, from: number, root: string): Moving | null {
  const run = readUvRun(args, from);
  if (!run) return { kind: "pypi" };
  if (run.withs.length) return run.withs[0] ?? { kind: "pypi" };
  return run.locked && lockInPlugin(root, run.project ?? ".") ? null : { kind: "pypi" };
}

/** Which of a runner's subcommands follows its global flags, and where its own arguments begin; null: none. */
function subOf(r: Runner, args: Args): { sub: string[]; from: number } | null {
  const i = skipFlags(args, 0, new Set(r.plain ?? []), new Set(r.valued ?? []));
  if (i < 0) return null;
  const sub = r.subs.find((s) => s.every((w, j) => args[i + j] === w));
  return sub ? { sub, from: i + sub.length } : null;
}

/** Whether a server as written may run another version on its next start (null: ion can see it won't). */
export function movingOf(server: Record<string, unknown>, root: string): Moving | null {
  const cmd = base(server.command);
  const r = RUNNERS[cmd];
  if (!r) return null;
  const args: Args = Array.isArray(server.args) ? server.args : [];
  const at = subOf(r, args);
  if (!at) return { kind: r.kind };
  if (r.kind === "docker") return dockerMoving(args, at.from);
  if (cmd === "uv" && at.sub.join(" ") === "run") return uvRunMoving(args, at.from, root);
  // Only plain switches before the package; any other flag (--package, -p, --from…) can change what runs.
  const i = skipFlags(args, at.from, PLAIN_FLAGS, new Set());
  if (i < 0) return { kind: r.kind };
  return specMoving(r.kind, args[i], i);
}

/** The server with its package pinned to `version`; null when ion didn't read which package it is. */
export function pinned(
  server: Record<string, unknown>,
  m: Moving,
  version: string,
): Record<string, unknown> | null {
  if (m.kind === "docker" || m.name === undefined || m.at === undefined || m.at < 0) return null;
  if (!Array.isArray(server.args)) return null;
  const args = [...(server.args as unknown[])];
  args[m.at] = m.kind === "npm" ? `${m.name}@${version}` : `${m.name}==${version}`;
  return { ...server, args };
}
