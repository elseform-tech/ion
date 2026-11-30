// The only place the daemon loads harness adapters (lint: ion/walls).
import { closeWarm, createAcpAdapter, GROK_BUILD, OPENCODE, type ProbePlace } from "@ion/adapter-acp";
import { createClaudeCodeAdapter } from "@ion/adapter-claude-code";
import { createCodexAdapter } from "@ion/adapter-codex";
import { createFakeAdapter } from "@ion/adapter-fake";
import {
  type CheckedCall,
  claudeByKind,
  type ClaudeCall,
  claudeMcp,
  type HarnessAdapter,
  type PickStyle,
} from "@ion/adapter-kit";
import type { SkillWhose } from "@ion/schema";
import { join } from "node:path";
import { MODELS_DIR, savedModels } from "./saved-models.js";

/** An agent ion knows: its adapter, its name, and the commands that sign in and install it. */
export type HarnessEntry = { adapter: HarnessAdapter; label: string; loginHint: string; install?: string };

/**
 * The command that installs each agent (Plan 21: a beginner without one is told how), checked on npm 2026-11-23:
 * opencode-ai, @xai-official/grok (Grok Build's `grok`, the version ion runs), @openai/codex, @anthropic-ai/claude-code.
 */
const INSTALL: Record<string, string> = {
  opencode: "npm i -g opencode-ai",
  "grok-build": "npm i -g @xai-official/grok",
  codex: "npm i -g @openai/codex",
  "claude-code": "npm i -g @anthropic-ai/claude-code",
};

/** Where and how ion's checks of an agent open it; set once at the daemon's start (none: the temp folder, unsandboxed). */
let probePlace: ProbePlace = {};

/** Sets where ion's sign-in and model checks open an agent: ion's data folder, in the daemon's sandbox. */
export function placeProbes(p: ProbePlace): void {
  probePlace = p;
}

const probes = () => probePlace;

/** Where each agent's last live model list is kept; set once at the daemon's start (none: nothing is kept). */
let modelsDir: string | null = null;

/** Sets ion's data folder, where each agent's last live model list is kept and read back after a restart. */
export function placeModels(dataDir: string): void {
  modelsDir = join(dataDir, MODELS_DIR);
}

const saved = (id: string) => savedModels(() => modelsDir, id);

const ENTRIES: Record<string, () => HarnessEntry> = {
  "claude-code": () => ({
    adapter: createClaudeCodeAdapter({ saved: saved("claude-code") }),
    label: "Claude Code",
    loginHint: "claude auth login",
  }),
  codex: () => ({
    adapter: createCodexAdapter({ saved: saved("codex") }),
    label: "Codex",
    loginHint: "codex login",
  }),
  "grok-build": () => ({
    adapter: createAcpAdapter(GROK_BUILD, { probes, saved: saved(GROK_BUILD.id) }),
    label: GROK_BUILD.label,
    loginHint: GROK_BUILD.loginHint,
  }),
  opencode: () => ({
    adapter: createAcpAdapter(OPENCODE, { probes, saved: saved(OPENCODE.id) }),
    label: OPENCODE.label,
    loginHint: OPENCODE.loginHint,
  }),
};

/**
 * Each agent made once (the user, 2026-11-29: a new adapter for every read meant a new model list, and so a fresh
 * Claude Code process, every time ion asked).
 */
const made = new Map<string, HarnessEntry>();
const entryOf = (id: string): HarnessEntry | undefined => {
  const make = Object.hasOwn(ENTRIES, id) ? ENTRIES[id] : undefined;
  if (!make) return undefined;
  let e = made.get(id);
  if (!e) {
    e = make();
    made.set(id, e);
  }
  return e;
};

/**
 * Stops the warm judge agents a daemon with this data folder started, and starts none for it after, on every agent
 * (ACP agents keep them: its close); `open`: it starts (again).
 */
export function stopWarmAgents(dataDir: string, open = false): Promise<void> {
  return closeWarm(dataDir, open);
}

/** Every harness ion knows (the fake one only for tests). */
export function harnessIds(): string[] {
  return [...Object.keys(ENTRIES), ...(process.env.ION_ALLOW_FAKE === "1" ? ["fake"] : [])];
}

/** The agents the app lists: real ones only; the fake one too in debug mode (ION_DEBUG=1). */
export function listedHarnessIds(): string[] {
  return harnessIds().filter((id) => id !== "fake" || process.env.ION_DEBUG === "1");
}

/** A harness by id, or null. The fake harness exists only for tests (ION_ALLOW_FAKE=1; ION_FAKE_SIGNED_OUT=1). */
export function getHarness(id: string): HarnessEntry | null {
  if (id === "fake" && process.env.ION_ALLOW_FAKE === "1")
    return {
      adapter: createFakeAdapter(),
      label: "Fake",
      loginHint: "ion fake login",
    };
  const one = entryOf(id);
  const e = one ? { ...one, install: INSTALL[id] } : null;
  return e && realAgentsOff() ? { ...e, adapter: { ...e.adapter, start: refuseInTests } } : e;
}

/**
 * Under tests (VITEST) without a live flag (ION_LIVE, ION_LIVE_GROK, ION_LIVE_CLAUDE, ION_LIVE_CODEX), no real agent
 * starts a session (pnpm check, 2026-11-22: a test's judge fell back to claude-code:haiku and called it; AGENTS.md: no
 * real model calls in tests).
 */
const realAgentsOff = () =>
  !!process.env.VITEST &&
  !Object.keys(process.env).some((k) => /^ION_LIVE(_\w+)?$/.test(k) && process.env[k] === "1");

const refuseInTests = (): never => {
  throw new Error("real agents are off in tests");
};

/**
 * The agents (their names) with no after-tool hook running for ion: none of their own, or one ion couldn't set up
 * (Codex not trusting it). Plugins' after-tool hooks are not on them (Plan 24 Task 5).
 */
export function agentsWithoutAfter(): string[] {
  return agentIdsWithoutAfter().map((id) => getHarness(id)!.label);
}

/** The same agents, by id (Plan 24 Task 6: Settings shows their faces). */
export function agentIdsWithoutAfter(): string[] {
  return listedHarnessIds().filter((id) => {
    const h = getHarness(id);
    return h && (!h.adapter.afterCall || h.adapter.afterOn?.() === false);
  });
}

/** Each agent's adapter, made once, for translating its calls. */
const translators = new Map<string, HarnessAdapter | null>();

/**
 * A call ion checks in Claude Code's names, for plugins' hooks (Plan 24 Task 3): by its agent's adapter, next to its
 * gate's mapping (`servers`: the run's, for an agent that doesn't say which server a tool is); at ion's gateway, the
 * server's own tool as `mcp__<server>__<tool>`, whatever the agent. An agent with no translation: by kind.
 */
export function claudeCalls(
  harness: string,
  call: CheckedCall,
  o: { servers: string[]; at?: string },
): ClaudeCall[] {
  if (o.at === "gateway" && call.mcpServer) return [claudeMcp(call.mcpServer, call.toolName, call.input)];
  if (!translators.has(harness)) translators.set(harness, getHarness(harness)?.adapter ?? null);
  return translators.get(harness)?.claudeCall?.(call, o.servers) ?? [claudeByKind(call)];
}

/** ion's own agent order, when you set none (quota-friendly first). */
const PREFERRED = ["opencode", "grok-build", "codex", "claude-code"];

/**
 * Your agent order (Settings → Agents; the user, 2026-11-22): the agents you put in order (ones ion knows), then the
 * rest in ion's own order.
 */
export function agentOrder(saved: string[]): string[] {
  const known = new Set([...PREFERRED, ...harnessIds()]);
  const yours = [...new Set(saved)].filter((id) => known.has(id));
  return [...yours, ...PREFERRED.filter((id) => !yours.includes(id))];
}

/** The agent to use when none is named: the chat's own while it's ready, else the first ready in your order. */
export function defaultAgent(ready: string[], own: string | null, order = PREFERRED): string | undefined {
  if (own && ready.includes(own)) return own;
  return order.find((id) => ready.includes(id)) ?? ready[0];
}

/** These agents best first: in your order, then the rest as given. */
export const byPreference = (ids: string[], order = PREFERRED): string[] => [
  ...order.filter((id) => ids.includes(id)),
  ...ids.filter((id) => !order.includes(id)),
];

/** The agent ion saves (the user's standing rule): never one ion's own model moves to unasked. */
const SAVED = "claude-code";

/** Whether ion's own model may go on this agent: any, but Claude Code only first in your order or alone ready. */
const mayGoOn = (id: string, order: string[], ready: string[]): boolean =>
  id !== SAVED || order[0] === SAVED || (ready.length === 1 && ready[0] === id);

/**
 * The agent ion's own model goes on when none is set or its own failed (Plan 21 audit, 2026-11-23: the judge quietly
 * went on Claude Code at Opus): the first in your order that's ready, not limited and not one of `not`; Claude Code
 * only when it's first in your order or the only one ready. None: undefined.
 */
export function nextInOrder(o: {
  order: string[];
  ready: string[];
  limited?: (id: string) => boolean;
  not?: string[];
  /** Every agent ready, when `ready` is only those fit for the work (a dream's: its web off). */
  signedIn?: string[];
}): string | undefined {
  const all = o.signedIn ?? o.ready;
  return byPreference(o.ready, o.order).find(
    (id) => !o.not?.includes(id) && !o.limited?.(id) && mayGoOn(id, o.order, all),
  );
}

/** These agents, but Claude Code unless it's first in your order or the only one ready. */
export const savingClaude = (ids: string[], order: string[], ready: string[]): string[] =>
  ids.filter((id) => mayGoOn(id, order, ready));

/** "<agent>:<its pinned judge model>", as its adapter pins it (PR #36 re-review, 2026-11-23), else undefined. */
export function judgePin(id: string): string | undefined {
  const j = getHarness(id)?.adapter.judge;
  return j ? `${id}:${j.model}` : undefined;
}

/** Whether ion ran its judge checks on this agent's pinned model before shipping it (the adapter says when). */
export const shippedChecked = (id: string): boolean => !!getHarness(id)?.adapter.judge?.checked;

/**
 * These agents strongest first, by the rank each adapter gives its strongest model (the user, 2026-11-23: ion's brain
 * is "the strongest model you're signed in to"); equal ranks keep their order.
 */
export const byStrength = (ids: string[]): string[] =>
  [...ids].sort(
    (a, b) => (getHarness(b)?.adapter.brain?.rank ?? 0) - (getHarness(a)?.adapter.brain?.rank ?? 0),
  );

/** An agent's strongest model for ion's brain, as its adapter says; null: its own default. */
export const brainModel = (id: string): string | null => getHarness(id)?.adapter.brain?.model ?? null;

/** These agents but the ones you marked "Avoid unless I ask" (PR #36 final review, 2026-11-24). */
export const notAvoided = (ids: string[], c: { agents?: Record<string, { avoid?: boolean } | undefined> }) =>
  ids.filter((id) => !c.agents?.[id]?.avoid);

/** An agent's name as ion says it ("Claude Code"), else its id. */
export const agentLabel = (id: string): string => getHarness(id)?.label ?? id;

/** Which agents ion can pass skills to (Plan 18, Task 5): Claude Code, through the Agent SDK's plugins. */
const SKILLS = new Set(["claude-code"]);

/**
 * Whose skill folders each agent reads itself (ion passes them nothing): Codex reads `~/.codex/skills` and
 * `.agents/skills`; opencode its own, Claude's and `.agents/skills`; Grok its own, Claude's and `.agents/skills`
 * (`grok inspect`, Grok 1.0.92; the user, 2026-11-22).
 */
const OWN_SKILLS: Record<string, SkillWhose[]> = {
  codex: ["codex", "shared"],
  opencode: ["opencode", "claude", "shared"],
  "grok-build": ["grok", "claude", "shared"],
};

/** By agent id, for the agents the app lists: whether it takes skills from ion, and whose folders it reads itself. */
export function skillReaders(): Record<string, { fromIon: boolean; own: SkillWhose[] }> {
  return Object.fromEntries(
    listedHarnessIds().map((id) => [id, { fromIon: SKILLS.has(id), own: OWN_SKILLS[id] ?? [] }]),
  );
}

/** How an agent takes what you picked with "/" (its adapter says; "tell" for one that doesn't). */
export const pickStyle = (id: string): PickStyle => getHarness(id)?.adapter.picks ?? "tell";

/** Whether an agent reads MCP resources (its adapter says): "@" lists them only for one that does. */
export const takesResources = (id: string): boolean => getHarness(id)?.adapter.mcpResources === true;

/**
 * Which agents load plugin skills from ion natively (Plan 24 Task 2), from the run's plugin folder: Claude Code (SDK
 * plugins), Codex (`skills/extraRoots/set`), Grok (`--plugin-dir`), opencode (`skills.paths`).
 */
const PLUGIN_SKILLS = new Set(["claude-code", "codex", "grok-build", "opencode"]);

/** Whether ion gives this agent the plugin skills you turned on. */
export const takesPluginSkills = (id: string): boolean => PLUGIN_SKILLS.has(id);

/**
 * Which agents run a plugin's subagents themselves (Plan 27), from the run's plugin folder: Claude Code (SDK plugins),
 * Grok (`--plugin-dir`), opencode (its `agent` config, inline). Codex has none: it calls them through ion's `subagent`
 * tool.
 */
const PLUGIN_AGENTS = new Set(["claude-code", "grok-build", "opencode"]);

/** Whether this agent runs the plugins' subagents you turned on itself. */
export const takesPluginAgents = (id: string): boolean => PLUGIN_AGENTS.has(id);

/** Whether ion passes skills to this agent (a plugin folder per run). */
export const takesSkills = (id: string): boolean => SKILLS.has(id);

/**
 * What each agent can take from ion, by agent id, for the agents the app lists: MCP servers (every one reaches the
 * agent at ion's URL for it, a local one run by ion, so an agent that takes http takes both), and skills.
 */
export function toolSupport(): Record<string, { http: boolean; stdio: boolean; skills: boolean }> {
  return Object.fromEntries(
    listedHarnessIds().map((id) => {
      const http = getHarness(id)?.adapter.mcpTransports.http ?? false;
      return [id, { http, stdio: http, skills: SKILLS.has(id) }];
    }),
  );
}
