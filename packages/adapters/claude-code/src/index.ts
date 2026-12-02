import type { HarnessAdapter } from "@ion/adapter-kit";
import { CAPABILITIES, FALLBACK_MODELS, parseAuthStatus } from "./capabilities.js";
import { getSessionMessages, query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import {
  cachedCatalog,
  type CatalogStore,
  capabilitiesWith,
  parseVersion,
  ResumeFailed,
  runLogout,
  whichAgent,
} from "@ion/adapter-kit";
import { type Exec, execNoShell, loginOnlyEnv } from "./cli.js";
import { claudeAfterCall, claudeCodeClaudeCall, claudeGateCall } from "./gate.js";
import { type QueryFn, startSession } from "./session.js";
import { readClaudeUsage } from "./usage.js";

export type { Exec } from "./cli.js";

export type ClaudeCodeDeps = {
  exec?: Exec;
  which?: (bin: string) => string | null;
  /** The SDK's query(); tests pass a scripted stand-in. */
  query?: QueryFn;
  /** Claude Code's own model list (`supportedModels()`); tests pass a stand-in. */
  listModels?: () => Promise<{ value: string; displayName: string }[]>;
  /** Whether Claude Code still has this session for this folder (to continue it). */
  sessionExists?: (sessionId: string, dir: string) => Promise<boolean>;
  /** Where its last live model list is kept (the daemon's data folder), shown at once after a restart. */
  saved?: CatalogStore;
};

/** Claude Code keeps sessions as transcripts per folder; a gone one has no messages. */
const sdkSessionExists = async (sessionId: string, dir: string) =>
  (await getSessionMessages(sessionId, { dir, limit: 1 }).catch(() => [])).length > 0;

export function createClaudeCodeAdapter(deps: ClaudeCodeDeps = {}): HarnessAdapter {
  const exec = deps.exec ?? execNoShell;
  const which = deps.which ?? ((b: string) => whichAgent(b));
  const binary = () => which("claude");
  const catalog = claudeCatalog(deps, binary);
  return {
    id: "claude-code",
    // ion's sandbox around the claude process (its own covers commands only, not its Read tool).
    sandbox: "ion",
    async detect() {
      const path = binary();
      if (!path) return { installed: false };
      const { stdout } = await exec(path, ["--version"], { env: loginOnlyEnv() });
      const version = parseVersion(stdout);
      return { installed: true, ...(version ? { version } : {}), path };
    },
    auth: claudeAuth(exec, binary),
    async readUsage(signal) {
      const path = binary();
      return path ? readClaudeUsage(path, signal) : null;
    },
    capabilities: capabilitiesWith(CAPABILITIES, catalog),
    refreshModels: () => catalog.refresh(),
    // The Agent SDK's mcpServers takes both.
    mcpTransports: { http: true },
    // No web on request (ion's dream): its web tools off with disallowedTools.
    noWeb: true,
    // Its models' standard context.
    contextTokens: 200_000,
    // ion's judge: Haiku, checked on your Mac like any other (PR #36 re-review, 2026-11-23: no special case).
    judge: { model: "haiku" },
    // ion's brain: Opus, the strongest of the agents ion knows (ranks: Claude 100, Codex 90, Grok 80, opencode 40).
    brain: { model: "opus", rank: 100 },
    // Claude Code runs `/command` (its own and its plugins') at the start of a prompt.
    picks: "slash",
    // It reads a server's resources (@server:uri, and its resource tools).
    mcpResources: true,
    gateCall: claudeGateCall,
    afterCall: claudeAfterCall,
    claudeCall: claudeCodeClaudeCall,
    async start(opts) {
      const path = binary();
      if (!path) throw new Error("Claude Code isn't installed");
      const auth = await this.auth.status();
      if (!auth.signedIn) throw new Error("Claude Code isn't signed in. Run: claude auth login");
      if (opts.resume && !(await (deps.sessionExists ?? sdkSessionExists)(opts.resume, opts.cwd)))
        throw new ResumeFailed("Claude Code no longer has this chat's session");
      return startSession(opts, {
        query: deps.query ?? (sdkQuery as unknown as QueryFn),
        binaryPath: path,
        authMethod: auth.method,
      });
    },
  };
}

/** Whether Claude Code is signed in (its own login only), and its own login and logout. */
function claudeAuth(exec: Exec, binary: () => string | null): HarnessAdapter["auth"] {
  return {
    async status() {
      const path = binary();
      if (!path) return { signedIn: false, method: "Not installed" };
      const r = await exec(path, ["auth", "status", "--json"], { env: loginOnlyEnv() });
      return parseAuthStatus(r.code, r.stdout);
    },
    // `claude auth login` opens your browser, and may then ask for a code pasted into it ("Paste code here if
    // prompted"): ion runs a login with no input, so it shows the command instead (review of #35, 2026-11-23).
    login: { command: "claude auth login" },
    logout: {
      command: "claude auth logout",
      run: () => runLogout(installed(binary()), ["auth", "logout"], loginOnlyEnv()),
    },
  };
}

/** Its binary, or why it can't sign in or out. */
function installed(path: string | null): string {
  if (!path) throw new Error("Claude Code isn't installed");
  return path;
}

/** Claude Code's models, the last live list kept (`deps.saved`); its aliases when it never listed them. */
function claudeCatalog(deps: ClaudeCodeDeps, binary: () => string | null) {
  return cachedCatalog(
    async (signal) => {
      const path = binary();
      if (!path && !deps.listModels) throw new Error("Claude Code isn't installed");
      const list = await (deps.listModels ?? (() => sdkModels(path ?? "", signal)))();
      // "default" isn't a model: it's what Claude Code picks when none is given.
      const models = list
        .filter((m) => m.value !== "default")
        .map((m) => ({ id: m.value, label: m.displayName }));
      return { models, defaultModel: null };
    },
    {
      fallback: { models: FALLBACK_MODELS, defaultModel: null },
      ...(deps.saved ? { saved: deps.saved } : {}),
    },
  );
}

/**
 * Claude Code's model list from an idle session: it starts, answers `supportedModels()` and is stopped before
 * any prompt is sent, so it costs nothing.
 */
async function sdkModels(
  binaryPath: string,
  signal: AbortSignal,
): Promise<{ value: string; displayName: string }[]> {
  const abort = new AbortController();
  signal.addEventListener("abort", () => abort.abort(), { once: true });
  // A prompt that never sends anything: the session only answers control requests.
  const never: AsyncIterable<never> = {
    [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<never>>(() => {}) }),
  };
  const q = sdkQuery({
    prompt: never,
    options: {
      pathToClaudeCodeExecutable: binaryPath,
      env: loginOnlyEnv(),
      settingSources: [],
      abortController: abort,
    },
  });
  try {
    return await q.supportedModels();
  } finally {
    abort.abort();
  }
}
