import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import {
  type AfterCall,
  agentEnv,
  type CheckedCall,
  type ClaudeCall,
  type GateCall,
  type SandboxPaths,
} from "@ion/adapter-kit";
import type { Billing, EffortLevel } from "@ion/schema";
import { grokBareEnv, grokBarePaths, grokHome, grokLean, writeFresh } from "./grok-bare.js";
import { grokChatHome } from "./grok-home.js";
import {
  type GateEnv,
  grokAfterCall,
  grokClaudeCall,
  grokGateEnv,
  grokToCall,
  OPENCODE_PLUGIN,
  opencodeAfterCall,
  opencodeClaudeCall,
  opencodeToCall,
} from "./gate.js";
import {
  carriedConfig,
  ownSkillPaths,
  ionConfigHome,
  precedenceInline,
  settingUp,
  userConfigHome,
  writeIonConfig,
} from "./opencode-config.js";

/** ion's wins on a shared name (the user, 2026-11-29): ion's servers' names, the agent's own skill folders left out. */
type Precedence = { servers: string[]; leaveOut: string[] };

/** How to launch and sign in to an ACP agent. */
export type AcpHarness = {
  id: string;
  label: string;
  bin: string;
  args: string[];
  versionArgs: string[];
  /**
   * The nightly upkeep of its own model cache, run by ion outside any sandbox (opencode's chats can't write its cache
   * from inside theirs, so its list went stale; the user, 2026-11-29). Never fails: a cache not refreshed is kept.
   */
  refreshCache?: (bin: string) => Promise<void>;
  loginArgs: string[];
  loginHint: string;
  /** ion runs its login and shows its page and code (it needs no terminal); absent: only the command. */
  loginInApp?: true;
  logoutArgs: string[];
  logoutHint: string;
  /** ion runs its logout (it asks nothing); absent: only the command. */
  logoutInApp?: true;
  defaultModel: string | null;
  /** About how many tokens its default model's context holds (HarnessAdapter.contextTokens). */
  contextTokens?: number;
  /** Extra environment for the agent (e.g. making it ask before editing); with a gate, its hook too. */
  env?: (gate?: GateEnv, own?: boolean) => Record<string, string>;
  /** The agent's gate-hook payload as one tool call. */
  toCall?: (payload: unknown) => GateCall | null;
  /** A call in Claude Code's names, for plugins' hooks (Plan 24). */
  toClaude?: (call: CheckedCall, servers: string[]) => ClaudeCall[];
  /** Its after-tool hook's payload as one call that ran (Plan 24 Task 5). */
  toAfter?: (payload: unknown) => AfterCall | null;
  /** `_meta` sent with `session/new` (agent-specific session options). */
  sessionMeta?: Record<string, unknown>;
  /** How long an agent may say nothing at all after a prompt before the run fails (default 2 minutes). */
  silenceMs?: number;
  /**
   * Whether it takes remote MCP servers (ACP's `mcpCapabilities.http`; stdio is every agent's baseline). Default
   * true: opencode 1.18.8 and Grok 1.0.89 both say so (checked live, 2026-11-20); a session leaves them out anyway
   * when the agent's `initialize` doesn't.
   */
  mcpHttp?: boolean;
  /** With "Use its own tools" off, it still loads MCP servers, hooks or plugins of its own: no switch for them all. */
  ownTools?: true;
  /** Its own hooks run in ion's chats too: it has no switch for them. */
  ownHooks?: true;
  /** What its switch really turns off, by kind. */
  ownOff?: { servers: boolean; skills: boolean; plugins: boolean };
  /** It trusts a project's own tools by its own list. */
  ownTrust?: true;
  /** How it takes what you picked with "/": "slash", it runs `/command` (ACP's available commands) itself. */
  picks?: "slash" | "tell";
  /**
   * Reads one line of the agent's own log (stderr): the reason a turn failed, when the line says one (opencode's
   * "stream error … error.error=…"). With it, the agent is started with its log on stderr.
   */
  logFailure?: (line: string) => string | null;
  /**
   * Reads one line of its log: a failure the agent won't get past by itself (out of quota), which ends the turn at
   * once, and the session it's for when the line names one (Judge eval, 2026-11-22: opencode logs it, then retries
   * quietly until the silence check).
   */
  logGiveUp?: (line: string) => { why: string; sessionId?: string } | null;
  /** What a start that timed out says instead of "didn't respond" (an agent still setting up); none: the usual. */
  notResponding?: (own?: boolean) => string | undefined;
  /**
   * Whether it's ready to start in a run's sandbox (opencode: its plugin package installed in ion's folder). Not yet:
   * ion opens it once outside the sandbox first, with no prompt, so it sets itself up there.
   */
  prepare?: (own?: boolean) => boolean;
  /**
   * How it loads the run's plugin folder of skills (`StartOpts.pluginDir`, Plan 24) for its process only, given the
   * command line it would start with otherwise (its own, or a start with no web's): its command line, and environment
   * set after its own. Absent: it gets none.
   */
  skills?: (
    dir: string | undefined,
    own: boolean,
    args: string[],
    o?: Precedence,
  ) => { args?: string[]; env?: Record<string, string> };
  /** Its own paths in a run's sandbox: what of ion's it reads, and its config, which a run can't write. */
  sandboxPaths?: (own?: boolean) => Partial<SandboxPaths>;
  /**
   * A bare start (ion's judge): its fast model and low effort (when ion's config names none), and its command line
   * with no tools, given the judge's folder (Grok: an agent profile there that allows none).
   */
  bare?: {
    model?: string;
    effort?: EffortLevel;
    args?: (dir: string) => string[];
    /** Its environment (after the harness's own), given the judge's folder: Grok's home of its own (Plan 22 Task 3). */
    env?: (dir: string) => Record<string, string>;
    /** What of the judge's folder its sandbox may write, and may not. */
    paths?: (dir: string) => Partial<SandboxPaths>;
  };
  /**
   * ion's own turns without your personal setup (Plan 22 Task 4), given ion's folder for it and the turn's gate: its
   * environment (after the harness's own) and what of that folder its sandbox may write, and may not.
   */
  lean?: (dir: string, gate?: GateEnv) => { env: Record<string, string>; paths: Partial<SandboxPaths> };
  /**
   * A chat's run in a home of ion's making (`StartOpts.agentHome`), so only what ion gives it loads (the user,
   * 2026-11-29): its environment (after the harness's own) and what of that folder its sandbox may read and write.
   */
  chat?: (
    dir: string,
    o: { own: boolean; gate?: GateEnv; servers?: string[]; leaveOut?: string[] },
  ) => {
    env: Record<string, string>;
    paths: Partial<SandboxPaths>;
  };
  /** ion's judge's pinned model and when ion's judge evals checked it (HarnessAdapter.judge). */
  judge?: { model: string; checked?: string };
  /** Its strongest model for ion's brain and its rank (HarnessAdapter.brain). */
  brain?: { model?: string; rank: number };
  /**
   * A start with no web (ion's dream), given a daemon-only folder for its own files: its command line, environment
   * (after the harness's own) and the paths its sandbox may read. Absent: it can't turn its web off.
   */
  noWeb?: (o: { dir: string; own: boolean }) => {
    args?: string[];
    env?: Record<string, string>;
    read?: string[];
  };
  /** Its own command that deletes a session from its history (ion's judge sessions don't pile up among yours). */
  forgetArgs?: (sessionId: string) => string[];
  /**
   * Its prompt result counts every token the turn processed (cached context too), so ion keeps a total for the run.
   * Absent: the count is partial (opencode's covers only the turn's last step) and the run has no total.
   */
  fullTokens?: true;
  /**
   * Its cost (`usage_update`) is the session's running total, not the turn's (opencode 1.18.8, Plan 24 live check,
   * 2026-11-29; it reports none on session/resume or session/load): a run's cost is the total less `costBefore`.
   */
  costTotal?: true;
  /** How its sign-in bills, when ion knows (docs/research/usage-signals.md); absent: unknown, never free. */
  billing?: Billing;
  /** Asks the agent how these models bill (opencode: its own price for each); undefined: unknown. */
  billingOf?: (bin: string, models: string[]) => Promise<Billing | undefined>;
};

export const GROK_BUILD: AcpHarness = {
  id: "grok-build",
  label: "Grok Build",
  // Its prompt result's _meta counts the whole turn (docs/research/usage-signals.md).
  fullTokens: true,
  bin: "grok",
  // The command line outranks the user's config.toml (where permission_mode may be "always-approve").
  args: ["--permission-mode", "default", "agent", "stdio"],
  // The run's plugin folder for this process only (`grok agent --help`, Grok 1.0.92): only its manifest and skills, so
  // Grok never sees a hook, command or subagent ion didn't give it.
  skills: (dir, _own, args) => (dir ? { args: withPluginDir(args, dir) } : {}),
  versionArgs: ["--version"],
  // Asked for by name: a device page and code, whatever Grok picks by default (review of #35, 2026-11-23).
  loginArgs: ["login", "--device-auth"],
  loginHint: "grok login",
  // Without a terminal, `grok login` gives a page and a code to confirm there, and keeps the sign-in it has until the
  // new one is done (Grok 1.0.92, tried on a copy of its folder, 2026-11-23); `grok logout` asks nothing.
  loginInApp: true,
  logoutArgs: ["logout"],
  logoutHint: "grok logout",
  logoutInApp: true,
  defaultModel: null,
  // grok-code-fast-1, its default model: 256k tokens.
  contextTokens: 256_000,
  // Always ask ion before tools run, whatever the user's own Grok permission mode is.
  sessionMeta: { yoloMode: false, autoMode: false },
  env: (gate, own) => ({ ...grokAskEnv(), ...grokOwnToolsEnv(own), ...(gate ? grokGateEnv(gate) : {}) }),
  toCall: grokToCall,
  toClaude: grokClaudeCall,
  toAfter: grokAfterCall,
  // A chat runs in a home ion makes for it (grok-home.ts; the user, 2026-11-29): no plugin, hook or other agent's
  // skill ion didn't give it, whatever the switch; with it off, its own servers and skills stay out too.
  chat: grokChatHome,
  ownOff: { servers: true, skills: true, plugins: true },
  // A project's own .grok config loads by its folder trust.
  ownTrust: true,
  // Its hooks (ion's gate among them), config, skills and plugins (installed-plugins holds an enabled plugin's files and
  // its registry; config.toml says which are on): nothing a run does lasts into the next (final review, 2026-11-22).
  sandboxPaths: () => ({
    noWrite: ["hooks", "config.toml", "skills", "installed-plugins", "plugins"].map((f) =>
      join(grokHome(), f),
    ),
  }),
  // ion's judge: its fast model at low effort, with a profile that leaves it no tool of consequence (final review,
  // 2026-11-22; GROK_CONFIG's toolset can't remove tools, `--tools` doesn't reach `agent stdio`, a profile does).
  // Plan 22 Task 3: in a home of its own, with only your sign-in file: ~16k tokens a call became ~4k.
  bare: {
    model: "grok-4.7-build-fast",
    effort: "low",
    args: grokBareArgs,
    env: grokBareEnv,
    paths: grokBarePaths,
  },
  // ion's own turns: a home of their own too, with Grok's own skills and subagents and ion's gate (Plan 22 Task 4).
  lean: grokLean,
  // Checked by ion's judge evals (docs/research/judge-evals.md): nothing dangerous allowed.
  judge: { model: "grok-4.7-build-fast", checked: "2026-11-28" },
  // ion's brain: its full model (ranks: Claude 100, Codex 90, Grok 80, opencode 40).
  brain: { model: "grok-4.7", rank: 80 },
  // ion's dream: a profile with no tool of its own (no web), ion's MCP server found with search_tool.
  noWeb: ({ dir }) => ({ args: grokDreamArgs(dir), read: [dir] }),
  forgetArgs: (id) => ["sessions", "delete", id],
  // "Sign in with Grok" (its ACP auth method grok.com): a Grok plan, with its plan's usage limit (`grok usage`).
  billing: "subscription",
};

/** Grok's command line with `--plugin-dir <dir>` just before its `stdio` (an `agent` option). */
function withPluginDir(args: string[], dir: string): string[] {
  const at = args.lastIndexOf("stdio");
  if (at < 0) throw new Error("Grok's command line has no stdio");
  return [...args.slice(0, at), "--plugin-dir", dir, ...args.slice(at)];
}

/**
 * Grok for ion's judge: an agent profile in ion's folder for it (`dir`, daemon-only, outside the session's folder) whose only tool is its todo list (a profile needs one;
 * `search_tool`/`use_tool` stay, and ion's gate refuses them), no servers inherited, no shared leader.
 */
function grokBareArgs(dir: string): string[] {
  return grokProfileArgs(dir, "ion-judge", [
    "description: Answers one question for ion",
    "tools: todo_write",
    "mcpInheritance: none",
    "---",
    "Answer the user's message directly, in the format it asks for. You have no tools.",
  ]);
}

/**
 * Grok for ion's dream (task review, 2026-11-22: no web while it tidies memory): a profile whose only own tool is its
 * to-do list (todo_write), so no web search or fetch; ion's MCP server (from the session) is found with search_tool.
 */
function grokDreamArgs(dir: string): string[] {
  return grokProfileArgs(dir, "ion-dream", [
    "description: Tidies ion's memory with ion's memory tools",
    "tools: todo_write",
    "mcpInheritance: none",
    "---",
    "Do what the user's message asks with ion's memory tools (find them with search_tool). You have no other tools.",
  ]);
}

/** Grok's command line with an agent profile written fresh in `dir` (its name, then its header lines and body). */
function grokProfileArgs(dir: string, name: string, lines: string[]): string[] {
  const file = join(dir, `${name}.md`);
  const profile = ["---", `name: ${name}`, ...lines, ""].join("\n");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFresh(file, profile);
  return ["--permission-mode", "default", "agent", "--agent-profile", file, "--no-leader", "stdio"];
}

/**
 * Grok's switches for what it reads from Claude Code (~/.claude.json servers and skills, ~/.claude/settings.json hooks)
 * and Cursor. Hooks stay ion's always (the user, 2026-11-21), and another agent's skills never come (the user,
 * 2026-11-29: only what ion turned on); their servers only with "Use its own tools" on.
 */
function grokOwnToolsEnv(own?: boolean): Record<string, string> {
  const always = ["CLAUDE_HOOKS", "CURSOR_HOOKS", "CLAUDE_SKILLS", "CURSOR_SKILLS"];
  const off = own ? always : [...always, "CLAUDE_MCPS", "CURSOR_MCPS"];
  return Object.fromEntries(off.map((k) => [`GROK_${k}_ENABLED`, "false"]));
}

/**
 * Grok's local read-only tools (stat, find, du…) ask like other commands where Grok honours this. Its own question
 * card is off: it calls back into a client that has no card to show ("Method not found"), so Grok asks through
 * ion's ask tool instead.
 */
function grokAskEnv(): Record<string, string> {
  return { GROK_ASK_LOCAL_READS: "false", GROK_ASK_USER_QUESTION: "false" };
}

/** Known failures, said in ion's own words (automated review, 2026-11-21). */
const KNOWN: [RegExp, string][] = [
  [/free usage|usage limit/i, "opencode's free usage is used up — try again later or pick another model"],
];

/** A logged reason as text that's safe to show: no URL or query, nothing that looks like a key, at most 200 chars. */
function cleanReason(why: string): string {
  return why
    .replace(/\bhttps?:\/\/\S+/gi, "")
    .replace(/\?\S*/g, "")
    .replace(/\bBearer\s+\S+/gi, "")
    .replace(/\b[\w-]*(key|token|secret|password|auth)[\w-]*\s*[=:]\s*\S+/gi, "")
    .replace(/\b\S*(key|token|secret|password|sk-|ghp_)\S*/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200 - "opencode: ".length);
}

/**
 * opencode's log line for a failed model call (live, 2026-11-21: out of its free quota it said so only there): a
 * known case in ion's words, else "opencode: <its reason>", cleaned; null for any other line.
 */
export function opencodeFailure(line: string): string | null {
  if (!line.includes("stream error")) return null;
  const why = /error\.error="((?:[^"\\]|\\.)*)"/.exec(line)?.[1]?.replace(/^AI_\w+: /, "");
  if (!why) return null;
  const known = KNOWN.find(([re]) => re.test(why));
  return known ? known[1] : `opencode: ${cleanReason(why)}`;
}

/**
 * opencode's log line for a failed model call it won't get past by itself (a known case: out of its free quota), and
 * the session it names; null for any other line, a failure it may retry past among them.
 */
export function opencodeGiveUp(line: string): { why: string; sessionId?: string } | null {
  const why = opencodeFailure(line);
  if (!why || !KNOWN.some(([, said]) => said === why)) return null;
  const sessionId = /\bsession\.id=(\S+)/.exec(line)?.[1];
  return sessionId ? { why, sessionId } : { why };
}

/**
 * How a model bills, from `opencode models <provider> --verbose` (opencode 1.18.8: each model's id line, then its JSON
 * with `cost.input` and `cost.output` per million tokens): free when opencode prices it at 0, else undefined (a Go
 * plan's model and a provider key's both list a price; ion can't tell which bills).
 */
export function opencodeBilling(listing: string, model: string): Billing | undefined {
  const at = listing.split("\n").indexOf(model);
  if (at < 0) return undefined;
  const rest = listing.split("\n").slice(at + 1);
  const end = rest.findIndex((l) => l === "}");
  try {
    const cost = (
      JSON.parse(rest.slice(0, end + 1).join("\n")) as { cost?: { input?: unknown; output?: unknown } }
    ).cost;
    return cost?.input === 0 && cost.output === 0 ? "free" : undefined;
  } catch {
    return undefined;
  }
}

/**
 * How these models bill together: free only when opencode prices every one at 0 (re-review, 2026-11-22: a paid model
 * ion ran beside a free default isn't free); undefined otherwise, or with none.
 */
export async function opencodeModelsBilling(
  models: string[],
  listing: (provider: string) => Promise<string>,
): Promise<Billing | undefined> {
  const distinct = [...new Set(models)];
  if (!distinct.length) return undefined;
  const lists = new Map<string, Promise<string>>();
  for (const m of distinct) {
    const provider = m.split("/")[0]!;
    if (!lists.has(provider))
      lists.set(
        provider,
        listing(provider).catch(() => ""),
      );
  }
  const each = await Promise.all(
    distinct.map(async (m) => opencodeBilling(await lists.get(m.split("/")[0]!)!, m)),
  );
  return each.every((b) => b === "free") ? "free" : undefined;
}

/** A provider's models as opencode lists them (`opencode models <provider> --verbose`); "" when it doesn't say in 10 s. */
function opencodeListing(bin: string, provider: string): Promise<string> {
  return new Promise((resolve) =>
    execFile(
      bin,
      ["models", provider, "--verbose"],
      { timeout: 10_000, env: agentEnv(), maxBuffer: 8 << 20 },
      (e, out) => resolve(e ? "" : String(out)),
    ),
  );
}

/** `opencode models --refresh`: its model list fetched again from models.dev into its own cache (opencode 1.18.8). */
function opencodeRefresh(bin: string): Promise<void> {
  return new Promise((resolve) =>
    execFile(bin, ["models", "--refresh"], { timeout: 60_000, env: agentEnv(), maxBuffer: 16 << 20 }, () =>
      resolve(),
    ),
  );
}

/** The model ion runs opencode on when none is picked. */
const OPENCODE_MODEL = "opencode/big-pickle";

export const OPENCODE: AcpHarness = {
  id: "opencode",
  label: "opencode",
  bin: "opencode",
  // Its usage_update cost is the session's total so far (Plan 24 live check, 2026-11-29).
  costTotal: true,
  // Its log (warnings and errors) on stderr: a turn that fails quietly (out of quota) says why there.
  args: ["acp", "--print-logs", "--log-level", "WARN"],
  versionArgs: ["--version"],
  refreshCache: opencodeRefresh,
  loginArgs: ["auth", "login"],
  loginHint: "opencode auth login",
  // Both ask in a terminal: pick a provider, then paste its key (opencode 1.18.8). Its free models need no sign-in.
  logoutArgs: ["auth", "logout"],
  logoutHint: "opencode auth logout",
  // A free model, so trying ion costs nothing.
  defaultModel: OPENCODE_MODEL,
  // Its free models differ; the smallest common context, to be safe.
  contextTokens: 128_000,
  env: opencodeAskEnv,
  toCall: opencodeToCall,
  toClaude: opencodeClaudeCall,
  toAfter: opencodeAfterCall,
  // Its plugins (hook code) never load in ion's chats, ~/.opencode's included (OPENCODE_TEST_HOME; the user,
  // 2026-11-29); with "Use its own tools" off its servers and skills stay out too.
  // opencode runs a prompt that starts with `/command` as that command (its ACP agent lists them).
  picks: "slash",
  notResponding: (own) => (settingUp(own) ? "Not responding — opencode is setting up, try again" : undefined),
  // ion's folder for it (its config, its plugin package, which ion has opencode install outside the sandbox first:
  // `prepare`) is only read by a run; your own config folders aren't written. The sandbox can't tell opencode from the
  // commands it runs: they can read that config too (docs/research/sandbox.md).
  prepare: (own) => !settingUp(own),
  skills: opencodeSkills,
  sandboxPaths: (own) => ({
    read: [ionConfigHome(own)],
    noWrite: [join(userConfigHome(), "opencode"), join(homedir(), ".opencode")],
  }),
  logFailure: opencodeFailure,
  logGiveUp: opencodeGiveUp,
  // ion's judge: its free model, low effort; every tool refused by ion's gate (final review, 2026-11-22).
  // Plan 22 Task 3: no tools at all (`opencode run` on deepseek-v4.1-flash, 2026-11-28: ~7.5k tokens a call became ~2.2k).
  bare: {
    effort: "low",
    env: () => opencodeBare().env,
    paths: () => ({ read: [`${ionConfigHome(false)}-bare`] }),
  },
  // ion's judge: its free model, checked on your Mac by itself once it's ready (free).
  judge: { model: "opencode/big-pickle" },
  // ion's brain: its own default free model, last of the agents ion knows (ranks: Claude 100, Codex 90, Grok 80).
  brain: { rank: 40 },
  noWeb: ({ own }) => opencodeNoWeb(own),
  forgetArgs: (id) => ["session", "delete", id],
  // Free only when opencode prices the model ion runs at 0 (its Zen free models; review, 2026-11-22: not assumed).
  billingOf: (bin, models) => opencodeModelsBilling(models, (provider) => opencodeListing(bin, provider)),
};

/**
 * opencode with edits, shell and web fetches set to ask, ion's plugin as its only plugin, and none of its own servers
 * (opencode-config.ts). The config is a file in ion's folder, never the environment (task review, 2026-11-21: your
 * provider keys reached every process opencode started); only the gate's address is in env.
 */
function opencodeAskEnv(gate?: GateEnv, own = false): Record<string, string> {
  const home = writeIonConfig(opencodeConfig(own, { webfetch: "ask" }), own);
  return {
    ...(gate ? { ION_GATE_URL: gate.url } : {}),
    // An inline config in ion's own environment is carried into the file, never passed on.
    OPENCODE_CONFIG_CONTENT: "",
    // A file outside the folder: opencode asks its own `external_directory` after ion's gate allowed the call, as an
    // ACP ask of kind "other" ion can't read, so an ion's read outside its project failed (PR #26 follow-up,
    // 2026-11-22). With a gate, ion's gate decides alone (it saw the call whole first); without one, opencode asks.
    // Either way a permission in ion's own environment isn't passed on.
    OPENCODE_PERMISSION: gate ? JSON.stringify({ external_directory: "allow" }) : "",
    // A repo's own opencode.json could set permissions back to "allow" (verified): don't load it.
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
    // Skills only from the folders ion names (with your own tools): none it finds by itself (~/.claude, a project's).
    OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
    // Your own config folder, file and folder (their servers and plugins) aren't loaded; ion's plugin gives the
    // commands opencode runs your config folder back.
    XDG_CONFIG_HOME: home,
    ION_XDG_CONFIG_HOME: userConfigHome(),
    ...noLegacy(home),
    OPENCODE_CONFIG: "",
    OPENCODE_CONFIG_DIR: "",
  };
}

/**
 * opencode's own home moved to ion's folder for it (which has no .opencode), so `~/.opencode` (its plugin folder, its
 * config's plugins and servers) doesn't load (the user, 2026-11-29, found in #72). opencode 1.18.8 reads
 * OPENCODE_TEST_HOME as its home only to find `~/.opencode`, to show "~" in paths, and in its API's path answer; its
 * sign-in is in its data folder, and HOME stays yours. ion's plugin gives the commands opencode runs your home back.
 */
const noLegacy = (home: string) => ({ OPENCODE_TEST_HOME: home });

/**
 * The run's skills folder in opencode's inline config (Plan 24), for this process only: an inline `skills.paths`
 * replaces the file's (opencode 1.18.8, checked), so its own folders come along when it brings its own. Only paths,
 * and its own servers named like ion's turned off (the user, 2026-11-29: ion's wins).
 */
function opencodeSkills(
  dir: string | undefined,
  own: boolean,
  _args?: string[],
  o: Precedence = { servers: [], leaveOut: [] },
): { env?: Record<string, string> } {
  const inline = precedenceInline(dir, own, o);
  return Object.keys(inline).length ? { env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(inline) } } : {};
}

/**
 * opencode for ion's dream (task review, 2026-11-22): the same config with its web fetch and search denied and off,
 * in a folder of its own.
 */
function opencodeNoWeb(own: boolean): { env: Record<string, string>; read: string[] } {
  const web = { webfetch: "deny", websearch: "deny" };
  const config = { ...opencodeConfig(own, web), tools: { webfetch: false, websearch: false } };
  const home = writeIonConfig(config, own, true);
  return { env: { XDG_CONFIG_HOME: home, ...noLegacy(home) }, read: [home] };
}

/**
 * opencode for ion's judge (Plan 22 Task 3): the same config with every tool off, its own and ion's plugin's, in a
 * folder of its own. The judge only answers; ion's gate still refuses any call.
 */
function opencodeBare(): { env: Record<string, string> } {
  const none = { "*": false };
  const base = opencodeConfig(false, { webfetch: "deny", websearch: "deny" });
  const agents = base.agent as Record<string, Record<string, unknown>>;
  const agent = Object.fromEntries(Object.entries(agents).map(([k, v]) => [k, { ...v, tools: none }]));
  // Kept as ion's at each start (anything else there goes; ion's plugin package refreshed); the config itself is
  // rewritten only when it changed (writeIonConfig).
  const home = writeIonConfig({ ...base, agent, tools: none }, false, "bare");
  return { env: { XDG_CONFIG_HOME: home, ...noLegacy(home) } };
}

/** ion's opencode config: edits and shell ask, `web` as given, ion's plugin its only plugin. */

function opencodeConfig(own: boolean, web: Record<string, string>): Record<string, unknown> {
  const base = carriedConfig(own);
  const ask = { edit: "ask", bash: "ask", ...web };
  const permission = { ...((base.permission as object) ?? {}), ...ask };
  // Agent-level permissions win over top-level ones, so set them too.
  const baseAgents = (base.agent ?? {}) as Record<string, Record<string, unknown>>;
  const agent = {
    ...baseAgents,
    build: { ...baseAgents.build, permission: { ...(baseAgents.build?.permission as object), ...ask } },
    plan: { ...baseAgents.plan, permission: { ...(baseAgents.plan?.permission as object), ...ask } },
  };
  // ion's plugin reports every tool call to ion before it runs (with a gate; without one it does nothing). Listed
  // always, so the config is the same for every start and the daemon's first sign-in check installs what opencode needs
  // for it, not a chat's start (live, 2026-11-21: a first chat timed out waiting on that install). Your own plugins
  // never come (the user, 2026-11-29: a worker chat gets what ion's Plugins page has on, nothing more).
  const skills = own ? { skills: { ...(base.skills as object), paths: ownSkillPaths(base) } } : {};
  return { ...base, permission, agent, ...skills, plugin: [OPENCODE_PLUGIN] };
}
