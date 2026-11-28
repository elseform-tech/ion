/**
 * A local MCP server that follows a moving version (research, 2026-11-28: `npx @playwright/mcp@latest` downloads new
 * code on every start). It fails closed (automated scan, 2026-11-28): a server a package runner starts is moving unless
 * its package names an exact x.y.z. `name` and `at` (which argument names the package) are there only when ion read
 * them: then it can pin the server at install; else turning it on asks first.
 */
export type Moving = { kind: "npm" | "pypi"; name?: string; at?: number };

type Runner = { kind: "npm" | "pypi"; sub?: string };
/** Package runners, by command: `sub` is the word that must follow (`pnpm dlx`). */
const RUNNERS: Record<string, Runner[]> = {
  npx: [{ kind: "npm" }],
  bunx: [{ kind: "npm" }],
  pnpx: [{ kind: "npm" }],
  pnpm: [{ kind: "npm", sub: "dlx" }],
  yarn: [{ kind: "npm", sub: "dlx" }],
  npm: [{ kind: "npm", sub: "exec" }],
  bun: [{ kind: "npm", sub: "x" }],
  uvx: [{ kind: "pypi" }],
  pipx: [{ kind: "pypi", sub: "run" }],
};
const NPM = /^((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)(?:@(.+))?$/i;
const PYPI = /^([a-z0-9][\w.-]*)(?:(?:==|@)(.+))?$/i;
const EXACT = /^\d+\.\d+\.\d+$/;
/** Flags that only switch something on, and take no value. */
const PLAIN_FLAGS = new Set(["-y", "--yes", "-q", "--quiet", "--silent"]);

/** The command's own name (`/usr/local/bin/npx` → `npx`). */
const base = (c: unknown) => (typeof c === "string" ? (c.split("/").at(-1) ?? "") : "");

/** Which runner starts this, and where its own arguments begin; null for any other command. */
function runnerOf(command: unknown, args: unknown[]): { kind: Runner["kind"]; from: number } | null {
  const r = RUNNERS[base(command)]?.find((x) => !x.sub || args[0] === x.sub);
  return r ? { kind: r.kind, from: r.sub ? 1 : 0 } : null;
}

/** Whether a server as written may run another version on its next start. */
export function movingOf(server: Record<string, unknown>): Moving | null {
  const args = Array.isArray(server.args) ? server.args : [];
  const r = runnerOf(server.command, args);
  if (!r) return null;
  const rest = args.slice(r.from);
  // Only plain switches before the package; any other flag (--package, -p, --from…) can change what runs.
  const i = rest.findIndex((a) => typeof a !== "string" || !PLAIN_FLAGS.has(a));
  const spec = rest[i];
  if (i < 0 || typeof spec !== "string" || spec.startsWith("-")) return { kind: r.kind };
  const m = (r.kind === "npm" ? NPM : PYPI).exec(spec);
  if (!m?.[1]) return { kind: r.kind };
  if (m[2] && EXACT.test(m[2])) return null;
  return { kind: r.kind, name: m[1], at: r.from + i };
}

/** The server with its package pinned to `version`; null when ion didn't read which package it is. */
export function pinned(
  server: Record<string, unknown>,
  m: Moving,
  version: string,
): Record<string, unknown> | null {
  if (m.name === undefined || m.at === undefined || !Array.isArray(server.args)) return null;
  const args = [...(server.args as unknown[])];
  args[m.at] = m.kind === "npm" ? `${m.name}@${version}` : `${m.name}==${version}`;
  return { ...server, args };
}
