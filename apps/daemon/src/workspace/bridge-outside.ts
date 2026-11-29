import { createHash } from "node:crypto";
import { type McpSpec, type RunSandbox, type SandboxAllow, withPaths } from "@ion/adapter-kit";
import { unpinned } from "./unpinned.js";

type Spec = McpSpec & { transport: "stdio" };

/**
 * How a server runs, as you let it (the user and the security review, 2026-11-29): in ion's sandbox; looser (only
 * LaunchServices' lookup allowed, which a browser needs to start: ion's folders, the agents' config, starting apps
 * and Apple Events stay out of reach); or with no sandbox, asked only after the looser one wasn't enough.
 */
export type Level = "in" | "loose" | "none";

/** A server as ion asks about it: its key, what it runs, its name; `none`: the no-sandbox step, with its command. */
export type OutsideServer = {
  key: string;
  hash: string;
  name: string;
  kind: "server";
  onceOnly?: true;
  none?: true;
  line?: string;
};

/** Letting a run's servers out: whether you allowed one, its Allow once used up, and ion's question. */
export type BridgeOutside = {
  allowed(t: OutsideServer): Promise<boolean>;
  used(key: string): void;
  blocked(t: OutsideServer): void;
};

/** The call a server was on when its sandbox blocked it (ion's words, for the judge). */
export type BridgeCall = { toolName: string; kind: string; summary: string; input: Record<string, unknown> };

/**
 * macOS: what the OS says ion's sandbox blocked for a run's servers (the user, 2026-11-29): its sandbox's tag and what's
 * allowed it in this chat, and hearing what's blocked while it runs, decided with the call going on then.
 */
export type BridgeReport = {
  paths(t: OutsideServer): Promise<{ tag: string; allow: SandboxAllow[] }>;
  watch(t: OutsideServer, tag: string, call: () => BridgeCall | undefined): { end(): Promise<void> };
};

/** A browser can't start its own sandbox inside ion's: when LaunchServices' lookup is allowed, Playwright is told. */
export const browserEnv = (allow: SandboxAllow[]): Record<string, string> =>
  allow.some((a) => a.op === "mach") ? looseEnv("loose") : {};

/** Its two steps as ion asks about them: the looser sandbox, then none (its key `#none`, saying what it runs). */
export function stepsOf(spec: Spec): { loose: OutsideServer; none: OutsideServer } {
  const loose: OutsideServer = {
    key: spec.letOut?.key ?? `server:${spec.name}`,
    hash:
      spec.letOut?.hash ??
      createHash("sha256")
        .update(JSON.stringify([spec.command, spec.args]))
        .digest("hex")
        .slice(0, 32),
    name: spec.name,
    kind: "server",
    // What it runs can change under the same command: never Always. An unpinned package (security review, 2026-11-29);
    // a repo's own server, run from its project's folder, or one from the chat's worktree, where the agent can edit
    // the script (background security review, 2026-11-29).
    ...(unpinned(spec.command, spec.args) || spec.cwd || spec.worktreeCode
      ? { onceOnly: true as const }
      : {}),
  };
  const line = [spec.command, ...spec.args].join(" ");
  return { loose, none: { ...loose, key: `${loose.key}#none`, none: true, line } };
}

/** How you let it run now, its Allow once used up (no sandbox here, or nothing to ask: as it is). */
export async function levelOf(
  spec: Spec,
  o: { sandbox?: RunSandbox; outside?: BridgeOutside },
): Promise<Level> {
  if (!o.sandbox || !o.outside) return "in";
  const steps = stepsOf(spec);
  for (const [level, t] of [
    ["none", steps.none],
    ["loose", steps.loose],
  ] as const)
    if (await o.outside.allowed(t).catch(() => false)) {
      o.outside.used(t.key);
      return level;
    }
  return "in";
}

/** Its sandbox at this level: ion's, with its own folder writable and its plugin's readable; looser; or none. */
export function boxOf(level: Level, sb: RunSandbox | undefined, own: { write: string[]; read: string[] }) {
  if (level === "none") return undefined;
  const box = withPaths(sb, own);
  return box && level === "loose" ? { ...box, paths: { ...box.paths, launchServices: true } } : box;
}

/**
 * Inside even a looser sandbox a browser can't start its own (macOS refuses a sandbox inside one): Playwright's server
 * is told to start Chrome without it. Checked live, 2026-11-29: with both, Chrome opens example.com.
 */
export const looseEnv = (level: Level): Record<string, string> =>
  level === "loose" ? { PLAYWRIGHT_MCP_SANDBOX: "false" } : {};

/**
 * The next step to ask about. What the server's own process did (it couldn't start, or stopped at once) may lead to
 * no sandbox, after the looser one; a tool's words (which can carry what the agent sent) only ever to the looser one.
 */
export function nextStep(level: Level, spec: Spec, byProcess: boolean): OutsideServer | null {
  const steps = stepsOf(spec);
  if (level === "in") return steps.loose;
  return level === "loose" && byProcess ? steps.none : null;
}

/** A browser's own abort, in the launch log Playwright returns: `<process did exit: …, signal=SIGABRT>`. */
const BROWSER_ABORT = /<process did exit: exitCode=null, signal=SIG(ABRT|TRAP)>/;

export const browserAborted = (text: string): boolean => BROWSER_ABORT.test(text);
