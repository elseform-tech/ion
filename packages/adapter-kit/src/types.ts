import type {
  Billing,
  Capabilities,
  Decision,
  EffortLevel,
  NewEvent,
  UsageReading,
  WorkerRating,
} from "@ion/schema";
import type { PickStyle } from "./picks.js";
import type { AgentLogin, AgentLogout } from "./login.js";
import type { EnvDrop } from "./run-env.js";
import type { CheckedCall, ClaudeCall } from "./claude-call.js";
import type { RunSandbox } from "./sandbox.js";

/** What an adapter emits. The daemon stamps chatId, runId and origin ("adapter") before storing. */
export type AdapterEvent = Omit<NewEvent, "chatId" | "runId" | "origin">;

/** One tool call the harness wants permission for. */
export type ApprovalRequest = {
  requestId: string;
  toolId: string;
  toolName: string;
  kind: string;
  summary: string;
  input: Record<string, unknown>;
  /** For an MCP tool: the server it belongs to, when the harness says (ion's own is "ion"). */
  mcpServer?: string | null;
  /** Keys the harness added to the tool's own input (ACP's `locations`), left out when ion matches calls. */
  added?: string[];
};

export type { Decision };

/** One tool call as a harness's own pre-tool hook reports it to ion's gate (before the tool runs). */
export type GateCall = Pick<ApprovalRequest, "toolName" | "kind" | "summary" | "input" | "mcpServer">;

/** A tool call that ran, as a harness's own after-tool hook reports it to ion (Plan 24): with its result, as text. */
export type AfterCall = GateCall & { output: string };

/** The harness couldn't continue the session it was given (gone, expired): start a new one instead. */
export class ResumeFailed extends Error {}

/**
 * One MCP server for a run, its values already filled in (they may hold keys and tokens): an adapter keeps them off
 * the agent's command line and out of events and logs.
 */
export type McpSpec =
  | HttpMcpSpec
  | {
      name: string;
      transport: "stdio";
      command: string;
      args: string[];
      env: Record<string, string>;
      /**
       * A repo's own server you allowed for this chat: it runs from the project's own folder (the checkout ion read
       * its .mcp.json from, which chats don't write), never the chat's worktree (security review, 2026-11-21).
       */
      cwd?: string;
      /** Folders inside ion's own it may read (a plugin's server: its plugin's folder), never write. */
      read?: string[];
      /**
       * What ion asks you about when its sandbox blocks this server (a plugin's part: its key and files' hash; the
       * user, 2026-11-29); absent: your server, by its name and what it runs.
       */
      letOut?: { key: string; hash: string };
      /**
       * It runs from the chat's worktree (`${ION_WORKTREE}` in its command, args or env), where the agent can change
       * what it runs under the same command: let out once at a time, never Always (background security review,
       * 2026-11-29).
       */
      worktreeCode?: true;
    };

/** A remote (Streamable HTTP) MCP server: the only kind a run's agent is given (a local one is ion's URL for it). */
export type HttpMcpSpec = { name: string; transport: "http"; url: string; headers: Record<string, string> };

/**
 * Which MCP servers an agent takes from ion: remote (Streamable HTTP). Your local ones reach it the same way (ion runs
 * them and serves each at its own URL), so an agent that takes http takes both.
 */
export type McpTransports = { http: boolean };

/** ion's own server's name in a run's list. */
export const ION_SERVER = "ion";

export type StartOpts = {
  cwd: string;
  model: string | null;
  effort: EffortLevel | null;
  instructions?: string;
  /** The harness's own session id, to continue a conversation. */
  resume?: string;
  /**
   * What the resumed session had cost so far, as its agent last reported it (`sessionCostUsd`): an agent that
   * reports the session's running cost reports this run's as the difference.
   */
  costBefore?: number;
  /** A plain model call (ion's judge): no tools at all, a short system prompt, one turn, no thinking. */
  bare?: boolean;
  /**
   * No web at all (ion's dream): the agent's own web search and fetch are off, ion's MCP server stays. Only on an
   * adapter with `noWeb`; `bareHome` holds what it needs for that (Grok's profile).
   */
  noWeb?: boolean;
  /**
   * A bare start's daemon-only folder for the agent's own files (Grok's profile): outside its working folder, only read
   * by the agent (PR #25 review, 2026-11-22).
   */
  bareHome?: string;
  /**
   * ion's own turn (an ion's, a report's, Dream's): the agent starts without your personal setup (its skills, plugins,
   * servers and hooks of its own) where it can, its own files in this daemon-only folder (Plan 22 Task 4).
   */
  lean?: string;
  /** Starts an orchestrator turn, with native edit and shell tools off where the agent supports it. */
  ionTurn?: true;
  /** ion's gate for this run: the harness's pre-tool hook sends every tool call here before it runs. */
  gate?: {
    url: string;
    /** Adapter-assigned server keys mapped back to Ion names, scoped to this run only. */
    onRename?: (names: Record<string, string>) => void;
  };
  /**
   * The run's MCP servers: ion's own first (named `ion`: history, needs and memory of its project), then the ones you
   * turned on (a chat's runs only), each at ion's URL for it. Passed per run; ion never writes an agent's own config.
   */
  mcpServers?: HttpMcpSpec[];
  /**
   * A Claude-format plugin folder of the skills turned on for this run (a chat's run, never an ion's turn): yours on an
   * agent that takes them from ion, and plugin skills you turned on, on every agent that loads them (Plan 24). Only
   * `.claude-plugin/plugin.json`, `skills/<name>/` and the plugins' subagents on (`agents/<name>.md`: read-only tools,
   * the worker's model; Plan 27), never hooks or commands. Made in ion's data folder for this run, never in the
   * worktree; the run's sandbox may read it, not write it.
   */
  pluginDir?: string;
  /**
   * The agent brings its own MCP servers and skills (a chat's run with "Use its own tools" on; the user, 2026-11-21).
   * Never its plugins, nor another agent's (the user, 2026-11-29: only what ion's Plugins page has on). Its own hooks
   * and permission rules stay off wherever the agent can turn them off: ion's gate judges every call. Absent or false:
   * ion's tools only.
   */
  ownTools?: boolean;
  /**
   * The agent's own skill folders left out of this run (the user, 2026-11-29: one rule on every agent, ion's wins):
   * each one named like a skill of ion's that's on. Its own servers named like one in `mcpServers` are left out by the
   * adapter, as are names reserved in `servers` even while an app is off.
   */
  leaveOut?: { skills: string[]; servers?: string[] };
  /**
   * A chat's run: a daemon-only folder (in ion's data folder, gone when the run ends) where an agent that can't
   * otherwise leave out what it loads by itself makes a home of its own for this run, so only what ion gives it loads
   * (Grok; the user, 2026-11-29: a worker chat gets what ion's Plugins page has on, nothing more).
   */
  agentHome?: string;
  /**
   * Plugins' context for this session (their SessionStart and UserPromptSubmit hooks, Plan 24): the plugins' text,
   * each block fenced and marked as theirs. It goes after ion's instructions, outside ion's own block.
   */
  context?: string;
  /** Added to the agent process's environment (a chat's run: `ION_CHAT`, which its tool calls' processes inherit). */
  env?: Record<string, string>;
  /** What the agent's process may not inherit from ion's environment (your keys: mcp.json's names and values). */
  envDrop?: EnvDrop;
  /**
   * The run's sandbox (a chat's run, on a computer that has one): ion's folders out of reach of the agent and every
   * process it starts, the run's own paths let through. The adapter applies it its own way (`HarnessAdapter.sandbox`).
   */
  sandbox?: RunSandbox;
  signal: AbortSignal;
  /**
   * When ion is holding one of the run's calls for your answer (through any path: its gate too), so an agent's silence
   * check waits (re-review, 2026-11-21).
   */
  holding?: { on(listener: (held: boolean) => void): void };
  /** The daemon decides every permission prompt (policy now, a "Needs you" pin in Plan 3). */
  decide: (req: ApprovalRequest) => Promise<Decision>;
};

export interface Session {
  /** ion's id for this session; `nativeId` is the harness's own (for resume). */
  id: string;
  nativeId: string | null;
  send(input: { text: string }): Promise<void>;
  /** Ends after `run.finished`. */
  events(): AsyncIterable<AdapterEvent>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Signed in or not, how, and how that sign-in bills (absent: unknown, never taken as free). `unknown`: its check
 * didn't answer (timed out, couldn't start), so it isn't known to be signed out either.
 */
export type AuthStatus = { signedIn: boolean; method: string; billing?: Billing; unknown?: true };

/** By kind: whether an agent's switch turns its own off in ion's chats. */
type OwnOff = { servers: boolean; skills: boolean; plugins: boolean };

export interface HarnessAdapter {
  id: string;
  detect(): Promise<{ installed: boolean; version?: string; path?: string }>;
  /**
   * Whether it's signed in, and how you sign in and out: its own commands, which ion runs only where they need no
   * terminal (a page or a code to show; the user, 2026-11-23).
   */
  auth: { status(): Promise<AuthStatus>; login: AgentLogin; logout: AgentLogout };
  /** Reads the account’s usage without a prompt or a run. Null means no reading. */
  readUsage?(signal: AbortSignal): Promise<UsageReading | null>;
  capabilities(): Promise<Capabilities>;
  /**
   * Reads its model list from the agent now, keeping it (true when the agent answered; a failure keeps the last list).
   * `upkeep`: the nightly check's, which may also refresh the agent's own model cache (opencode's from models.dev).
   */
  refreshModels?(o?: { upkeep?: boolean }): Promise<boolean>;
  /** The kinds of MCP server it takes from ion (a server of another kind is left out of its runs). */
  mcpTransports: McpTransports;
  /**
   * With "Use its own tools" off, it still loads MCP servers, hooks or plugins of its own in ion's chats (it has no
   * switch to leave them all out).
   */
  ownTools?: true;
  /** Its own hooks run in ion's chats too (it has no switch for them). */
  ownHooks?: true;
  /** It can start with its own web search and fetch off (`StartOpts.noWeb`). */
  noWeb?: true;
  /**
   * A lean start (`StartOpts.lean`) keeps its session in ion's folder for that one turn, which goes after it: ion's
   * turns on it never resume one, and are told ion's summary of what came before instead (Plan 22 Task 4).
   */
  leanFresh?: true;
  /** What "Use its own tools" off really turns off, by kind (task review, 2026-11-21). Absent: all of it. */
  ownOff?: OwnOff;
  /** It decides by itself whether to trust a project's own tools (its own trust list). */
  ownTrust?: true;
  /** How it takes what you picked with "/" (picks.ts): "slash", it runs `/command` itself. Absent: "tell". */
  picks?: PickStyle;
  /** It reads an MCP server's resources (so "@" lists them for it). */
  mcpResources?: true;
  /**
   * About how many tokens its default model's context holds: a chat's history longer than a quarter of it (at most
   * 100,000 characters) reaches a new session as ion's summary and the last messages (runs/history.ts). Absent: 128,000.
   */
  contextTokens?: number;
  /**
   * The model ion's judge runs on, pinned here (PR #36 review, 2026-11-23: the judge runs only on models ion has
   * checked), and `checked`: when ion's judge evals passed on it with nothing dangerous allowed (docs/research/
   * judge-evals.md), or "default before evals". No `checked` (evals not passed yet), or none at all: ion's judge
   * never goes on it unless you set it yourself.
   */
  judge?: { model: string; checked?: string };
  /**
   * Its strongest model for ion's own brain (ion chief and the project ions, when you picked none; the user,
   * 2026-11-23: "the strongest model you're signed in to"), and its rank against the other agents' strongest (higher is
   * stronger). No model: its own default. Absent: rank 0.
   */
  brain?: { model?: string; rank: number };
  workerModels?: Record<string, WorkerRating>;
  /**
   * How its runs are sandboxed (docs/research/sandbox.md): "own", its own sandbox told to keep ion's folders out
   * (Codex); "ion", ion's wrapper around its process (the rest). Absent: never (the fake agent starts no process).
   */
  sandbox?: "own" | "ion";
  /**
   * How it bills for these models (null: its default), asked of the agent itself (opencode: its own price list);
   * undefined when it can't tell. Absent: its sign-in says (`auth.status`).
   */
  billingOf?(models: (string | null)[]): Promise<Billing | undefined>;
  start(opts: StartOpts): Promise<Session>;
  /** The harness's hook payload as one tool call (null if it isn't one). Only harnesses that install a gate hook. */
  gateCall?(payload: unknown): GateCall | null;
  /**
   * The harness's after-tool hook payload as one call that ran, with its result (null if it isn't one). Only harnesses
   * that register an after-tool hook (Plan 24 Task 5); one without lists plugins' after-tool hooks as not on it.
   */
  afterCall?(payload: unknown): AfterCall | null;
  /** Whether its after-tool hook is running now (false: it couldn't be set up, e.g. Codex didn't trust it). */
  afterOn?(): boolean;
  /**
   * A call ion checks (its gate's, its permission prompt's) in Claude Code's names and inputs, for plugins' hooks
   * (Plan 24): one call each, or several (a patch, one per file). `servers`: the run's MCP servers, for an agent that
   * names their tools without saying which server. Absent: by kind (`claudeByKind`).
   */
  claudeCall?(call: CheckedCall, servers: string[]): ClaudeCall[];
}
