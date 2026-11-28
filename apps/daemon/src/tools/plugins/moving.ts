/**
 * A local MCP server that follows a moving version (research, 2026-11-28: `npx @playwright/mcp@latest` downloads new
 * code on every start). It fails closed (automated scan, 2026-11-28): a server a package runner starts is moving unless
 * its package names an exact x.y.z. `name` and `at` (which argument names the package) are there only when ion read
 * them: then it can pin the server at install; else turning it on asks first.
 */
export type Moving = { kind: "npm" | "pypi" | "docker"; name?: string; at?: number };

type Runner = { kind: "npm" | "pypi"; sub?: string[] };
/** Package runners, by command: `sub` is the words that must follow (`pnpm dlx`, `uv tool run`). */
const RUNNERS: Record<string, Runner[]> = {
  npx: [{ kind: "npm" }],
  bunx: [{ kind: "npm" }],
  pnpx: [{ kind: "npm" }],
  pnpm: [{ kind: "npm", sub: ["dlx"] }],
  yarn: [{ kind: "npm", sub: ["dlx"] }],
  npm: [{ kind: "npm", sub: ["exec"] }],
  bun: [{ kind: "npm", sub: ["x"] }],
  uvx: [{ kind: "pypi" }],
  uv: [{ kind: "pypi", sub: ["tool", "run"] }],
  pipx: [{ kind: "pypi", sub: ["run"] }],
};
const NPM = /^((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)(?:@(.+))?$/i;
/** A PyPI spec: only `==x.y.z` names a version (`pkg@1.0`, `pkg>=1` are moving: re-review, Minor 8). */
const PYPI = /^([a-z0-9][\w.-]*)(?:==(.+)|[@<>=!~].*)?$/i;
const EXACT = /^\d+\.\d+\.\d+$/;
/** Flags that only switch something on, and take no value. */
const PLAIN_FLAGS = new Set(["-y", "--yes", "-q", "--quiet", "--silent"]);
/** docker run's flags that take the next argument as their value. */
const DOCKER_VALUE_FLAGS = new Set([
  "-e",
  "--env",
  "-v",
  "--volume",
  "-p",
  "--publish",
  "--name",
  "--network",
  "-w",
  "--workdir",
  "--entrypoint",
  "--env-file",
  "-u",
  "--user",
  "--mount",
  "-l",
  "--label",
  "--platform",
  "--pull",
]);

/** The command's own name (`/usr/local/bin/npx` → `npx`). */
const base = (c: unknown) => (typeof c === "string" ? (c.split("/").at(-1) ?? "") : "");

/** Which runner starts this, and where its own arguments begin; null for any other command. */
function runnerOf(command: unknown, args: unknown[]): { kind: Runner["kind"]; from: number } | null {
  const r = RUNNERS[base(command)]?.find((x) => (x.sub ?? []).every((w, i) => args[i] === w));
  return r ? { kind: r.kind, from: r.sub?.length ?? 0 } : null;
}

/** A package spec at `at`: pinned (null) only at an exact x.y.z; else moving, with its name when ion read it. */
function specMoving(kind: Runner["kind"], spec: unknown, at: number): Moving | null {
  if (typeof spec !== "string" || spec.startsWith("-")) return { kind };
  const m = (kind === "npm" ? NPM : PYPI).exec(spec);
  if (!m?.[1]) return { kind };
  if (m[2] && EXACT.test(m[2])) return null;
  return { kind, name: m[1], at };
}

/** One `uv run` argument at `i`: what it adds is moving, pinned, or not a package at all (undefined). */
function uvArgMoving(args: unknown[], i: number): Moving | null | undefined {
  const a = args[i];
  if (a === "--with" || a === "-w") return specMoving("pypi", args[i + 1], i + 1);
  if (typeof a !== "string" || !a.startsWith("--with")) return undefined;
  return /^--with=[a-z0-9][\w.-]*==\d+\.\d+\.\d+$/i.test(a) ? null : { kind: "pypi" };
}

/** `uv run --with <pkg> …`: moving when a package it adds isn't at an exact version (a script alone isn't). */
function uvRunMoving(args: unknown[]): Moving | null {
  for (let i = 1; i < args.length; i++) {
    const m = uvArgMoving(args, i);
    if (m) return m;
  }
  return null;
}

/** `docker run … <image>`: moving unless its image names a digest or an exact x.y.z tag. */
function dockerMoving(args: unknown[]): Moving | null {
  if (args[0] !== "run") return null;
  let i = 1;
  while (i < args.length) {
    const a = args[i];
    if (typeof a !== "string" || !a.startsWith("-")) break;
    i += DOCKER_VALUE_FLAGS.has(a) ? 2 : 1;
  }
  const image = args[i];
  if (typeof image !== "string") return { kind: "docker" };
  if (/@sha256:[0-9a-f]{64}$/.test(image)) return null;
  const m = /^(.+?)(?::([\w.-]+))?$/.exec(image);
  const name = m?.[1] ?? image;
  return m?.[2] && EXACT.test(m[2]) ? null : { kind: "docker", name };
}

/** Whether a server as written may run another version on its next start. */
export function movingOf(server: Record<string, unknown>): Moving | null {
  const args = Array.isArray(server.args) ? server.args : [];
  if (base(server.command) === "docker") return dockerMoving(args);
  if (base(server.command) === "uv" && args[0] === "run") return uvRunMoving(args);
  const r = runnerOf(server.command, args);
  if (!r) return null;
  const rest = args.slice(r.from);
  // Only plain switches before the package; any other flag (--package, -p, --from…) can change what runs.
  const i = rest.findIndex((a) => typeof a !== "string" || !PLAIN_FLAGS.has(a));
  if (i < 0) return { kind: r.kind };
  return specMoving(r.kind, rest[i], r.from + i);
}

/** The server with its package pinned to `version`; null when ion didn't read which package it is. */
export function pinned(
  server: Record<string, unknown>,
  m: Moving,
  version: string,
): Record<string, unknown> | null {
  if (m.kind === "docker" || m.name === undefined || m.at === undefined || !Array.isArray(server.args))
    return null;
  const args = [...(server.args as unknown[])];
  args[m.at] = m.kind === "npm" ? `${m.name}@${version}` : `${m.name}==${version}`;
  return { ...server, args };
}
