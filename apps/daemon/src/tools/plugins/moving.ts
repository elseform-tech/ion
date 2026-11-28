/**
 * A local MCP server that follows a moving version (research, 2026-11-28: `npx @playwright/mcp@latest` downloads new
 * code on every start): the package, which registry has it, and which of its arguments names it. Pinned at install
 * when ion can find the version, else turning it on asks first.
 */
export type Moving = { kind: "npm" | "pypi"; name: string; at: number };

const RUNNERS: Record<string, "npm" | "pypi"> = {
  npx: "npm",
  bunx: "npm",
  uvx: "pypi",
};
const NPM = /^((?:@[\w.-]+\/)?[\w.-]+)(?:@(.+))?$/;
const PYPI = /^([\w.-]+)(?:(?:==|@)(.+))?$/;

/** The command's own name (`/usr/local/bin/npx` → `npx`). */
const base = (c: unknown) => (typeof c === "string" ? (c.split("/").at(-1) ?? "") : "");

/** The package a runner starts and the version it names (none: whatever is newest). */
function packageOf(kind: "npm" | "pypi", spec: string): { name: string; version?: string } | null {
  const m = (kind === "npm" ? NPM : PYPI).exec(spec);
  if (!m?.[1]) return null;
  return { name: m[1], ...(m[2] ? { version: m[2] } : {}) };
}

/** Whether a server as written runs the newest version of a package (`@latest`, or no version at all). */
export function movingOf(server: Record<string, unknown>): Moving | null {
  const kind = RUNNERS[base(server.command)];
  const args = Array.isArray(server.args) ? server.args : [];
  if (!kind) return null;
  const at = args.findIndex((a) => typeof a === "string" && !a.startsWith("-"));
  const p = at < 0 ? null : packageOf(kind, String(args[at]));
  if (!p) return null;
  return p.version === undefined || p.version === "latest" ? { kind, name: p.name, at } : null;
}

/** The server with its package pinned to `version`. */
export function pinned(server: Record<string, unknown>, m: Moving, version: string): Record<string, unknown> {
  const args = [...(server.args as unknown[])];
  args[m.at] = m.kind === "npm" ? `${m.name}@${version}` : `${m.name}==${version}`;
  return { ...server, args };
}
