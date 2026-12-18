import { type NativeBlock } from "../access/native-app.js";
import type { Commands } from "@ion/schema";
import type { HarnessEntry } from "../adapters/registry.js";
import type { HistoryMessage } from "../views/messages.js";
import type { RunTools } from "./config-reads.js";
import type { RunKeys } from "./run-env.js";
import type { Given } from "./servers.js";
import type { Access } from "../access/index.js";
import type { PluginEvents } from "../hooks/events.js";
import type { TheirRules } from "../access/agent-rules.js";
import type { Grants } from "../mcp/index.js";
import type { RunSkills } from "../skills/run.js";
import type { PickSource } from "../skills/picks.js";
import type { OwnForRun, RunOwn } from "../tools/own-run.js";
import type { RunAgent, RunServers } from "../tools/run-servers.js";
import type { AskBlocked, AskingRun, BeforeTool } from "./approvals.js";
import type { MemoryFiles } from "./history.js";
import type { KnownAgents } from "./ready.js";
import type { LaunchSandbox, SandboxCtx } from "./sandbox.js";
import type { SandboxReport } from "../needs/blocked-watch.js";
import type { Outside } from "../needs/outside.js";

/** What the run manager is given: ion's config and data folders, and what each run's checks and tools come from. */
export type RunCtx = {
  configFile: string;
  dataDir: string;
  random?: () => number;
  /** What ion knows of each agent (a message starts on it without asking the agent's CLI), and a re-read of one. */
  agents?: KnownAgents;
  /** Auto access: rules, then the judge (a quick model). Without it, Auto denies. */
  access?: Access;
  /**
   * ion's MCP server: each run gets a key for its own project, revoked when the run ends; and ion's memory: a new
   * session starts with the index of what its chat may see.
   */
  mcp?: { grants: Grants; url: () => string; memory?: MemoryFiles };
  ionBin?: string; // ion's own `ion` launcher's folder, first on every run's PATH

  /** ion's gate (`<base>/<key>`): harnesses with a hook report every tool call there before it runs. */
  gate?: { url: () => string };
  /** Asks you about a tool call ion stopped (the call waits for the answer). */
  askBlocked?: AskBlocked;
  /** Your "Before a tool runs" hooks (Settings → Tools → Hooks). */
  beforeTool?: BeforeTool;
  nativeBlock?: NativeBlock;
  reservedNames?: () => string[];
  /** Plugins' hooks on your message, a new agent session and a turn's end. */
  pluginEvents?: PluginEvents;
  /** A run's agent's own allow and deny rules, from your settings for it (they count as your decisions). */
  theirs?: (r: AskingRun) => TheirRules | null;
  /** Your MCP servers for a chat's run on this agent, and the ones it goes without (Settings → Tools). */
  servers?: (agent: RunAgent) => Promise<RunServers>;
  /** Asks when ion's sandbox blocks a run's local server; what you let out (the user, 2026-11-29). */
  outside?: Pick<Outside, "allowed" | "used" | "blocked" | "onAllow">;
  /** macOS: what the OS says ion's sandbox blocked for a run's servers and agent, and how it's decided (2026-11-29). */
  report?: SandboxReport;
  /** Your skills for a chat's run: a plugin folder made for it (null: none, or its agent doesn't take them). */
  skills?: RunSkills;
  /** What a chat's run brings of its agent's own (its servers, skills and plugins; "Use its own tools"). */
  own?: RunOwn;
  /** What "/" and "@" can pick for a chat on this agent in this project (a message's picks resolve here). */
  picks?: (agent: string, projectId: string) => Promise<PickSource>;
} & SandboxCtx;

/** A run and the options kept for all its attempts. */
export type Launch = import("../access/native-app.js").ServerAliases & {
  h: HarnessEntry;
  /** Its agent's id (its own allow and deny rules apply). */
  harness?: string;
  args: Commands["ask"]["args"];
  chatId: string;
  runId: string;
  cwd: string;
  /** The chat's earlier messages, for a new session that can't resume the old one (the newest, up to its budget). */
  history: HistoryMessage[];
  /** The history is longer than the agent's budget: a new session gets ion's summary and the last messages. */
  long?: { budget: number; brief?: string };
  /** ion's brief handing the chat to this agent (a limit): its text is the summary already. */
  handoff?: true;
  /** The harness session to continue on this try, if any. */
  resume?: string | null;
  /** A Stop hook's follow-up (Plan 24): not a message of yours. */
  followUp?: true;
  /** Its plugins' context for this try's instructions (a new session's, the message's). */
  pluginContext?: string;
  /** This try's first message starts with ion's memory index (its instructions say so only then). */
  index?: boolean;
  /** Its memory, read at its start: "none" (off in its project, or a chat you said not to remember), "project". */
  memory?: "none" | "project";
  projectId: string;
  /** Full access, or Auto (ion decides each action outside the worktree). */
  access: "auto" | "full";
  /** What you asked in this run, as you wrote it (the judge sees this, never the replayed history). */
  request: string;
  /** The scoped worker message for prompt hooks when ion starts the chat. */
  prompt?: string;
  /** This run's skills plugin (ion's data folder), when its agent takes skills from ion and some are on. */
  pluginDir?: string;
  /** The skills you picked with "/" (the judge is told, in ion's words). */
  picked?: string[];
  // & your MCP servers for this run, read at its start (its retries keep them, whatever changes meanwhile): what
  // its agent is given, what ion's gateway serves (local ones ion runs, stopped when it ends), and what the agent's
  // process may not inherit from ion's environment (your keys' names and values); its agent's own tools ("Use its own
  // tools"), read at its start. & its keys (from launch to its end).
} & Partial<Given & { own: OwnForRun } & RunTools> &
  RunKeys &
  LaunchSandbox;
