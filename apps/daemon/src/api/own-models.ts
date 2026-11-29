import { type Billing, EV } from "@ion/schema";
import { stopWarmAgents } from "../adapters/registry.js";
import { harnessRunner } from "../access/index.js";
import { ownAgents, readyNow } from "../access/judge-agents.js";
import { JudgeChecks, judgeCheckTime } from "../access/judge-check.js";
import { agentOrder, getHarness } from "../adapters/registry.js";
import { loadUserConfig } from "@ion/config";
import { type Recorder, usageView } from "../views/usage.js";
import { strongestBrain } from "../ions/brain.js";
import type { Db, EventStore } from "../store/index.js";
import { harnessInfos } from "./commands.js";

/** The agents signed in now (what's known; the judge and ion's brain pick from them). */
const readyAgents = readyNow(harnessInfos);

/**
 * The agents as ion's turns read them: all, one, and one read again when a turn finds it signed out or gone (Plan 22
 * final review, I1).
 */
export const ionAgents = () => ({
  agents: () => harnessInfos.list(),
  agent: (id: string) => harnessInfos.one(id),
  recheck: (id: string) => harnessInfos.recheck(id),
});

/** How an agent bills on this model: asked of the agent when it can say (opencode's prices), else its sign-in's. */
export async function billingOn(agent: string, model: string): Promise<Billing | null> {
  const a = getHarness(agent)?.adapter;
  if (a?.billingOf) return (await a.billingOf([model]).catch(() => undefined)) ?? null;
  return (await harnessInfos.one(agent).catch(() => undefined))?.billing ?? null;
}

/**
 * Whether it's a quiet night for ion's own check of a free agent (judgeCheckTime): quiet hours, nothing happening for
 * 30 minutes (counted from ion's start too), and you've answered one of ion's questions.
 */
function quietNight(store: EventStore, configFile: string): () => boolean {
  const seen = { at: new Date(), answered: false };
  const yours = (e: { type: string; data: unknown }) =>
    e.type === EV.needResolved && (e.data as { by?: unknown }).by === "you";
  seen.answered = store.read({ types: [EV.needResolved] }).some(yours);
  store.onAppend((e) => {
    seen.at = new Date();
    if (yours(e)) seen.answered = true;
  });
  return () =>
    judgeCheckTime({
      quiet: loadUserConfig(configFile).config.notifications.quiet,
      now: new Date(),
      lastEventAt: seen.at,
      answered: seen.answered,
    });
}

/** When ion first looks for free agents to check as judge, then how often (a free agent signed in later is found). */
const FIRST_LOOK_MS = 60_000;
const LOOK_EVERY_MS = 30 * 60_000;

/**
 * ion's own models' runners (PR #36, 2026-11-23): the judge (only on pairs ion checked on your agents, along your
 * order), ion's quick model (low-decision work, your order), ion's brain at Medium (answering from your decisions: the
 * strongest model you have unless you picked one), and ion's checks of each agent's judge model (free agents checked
 * by themselves, quietly, once ready).
 */
export function ownModels(
  opts: { dataDir: string; configFile: string },
  d: { db: Db; store: EventStore },
  record: Recorder,
) {
  const { db } = d;
  // A daemon with this data folder may have warm judges again (one closed before, in this process, ended them).
  void stopWarmAgents(opts.dataDir, true);
  const state: { judges?: JudgeChecks } = {};
  const strongest = async () => {
    const b = await strongestBrain({
      configFile: opts.configFile,
      db,
      agents: () => harnessInfos.soon(1000),
    });
    return b ? [b.agent, b.model].filter(Boolean).join(":") : undefined;
  };
  const passed = (id: string) => state.judges?.passed(id) ?? false;
  // A judge, check or quick-model call that finds its agent signed out has it read again (Plan 22 final review, I1).
  const recheck = (id: string) => harnessInfos.recheck(id);
  const known = (id: string) => harnessInfos.one(id);
  const own = ownAgents({ ...opts, record, recheck, known }, db, { ready: readyAgents, passed, strongest });
  const judge = harnessRunner(own);
  const config = () => loadUserConfig(opts.configFile).config;
  const judges = new JudgeChecks({
    dataDir: opts.dataDir,
    // What a check spends is ion's checks, not the judge (Plan 22 Task 1).
    run: harnessRunner(own, "judge", "checks"),
    ready: readyAgents,
    billing: billingOn,
    // Only when it needs one, on Automatic's first free agent, stopping at its limit (Plan 21, 2026-11-28).
    limited: (id) => usageView.agents(db, new Date())[id]?.limitedUntil ?? null,
    avoided: (id) => !!config().agents?.[id]?.avoid,
    order: () => agentOrder(config().routing.order),
  });
  state.judges = judges;
  // Only on a quiet night, idle, after your first answer (Plan 21's final review, 2026-11-28).
  const quiet = quietNight(d.store, opts.configFile);
  const look = () => {
    if (quiet()) judges.checkFree().catch(() => undefined);
  };
  setTimeout(look, FIRST_LOOK_MS).unref();
  setInterval(look, LOOK_EVERY_MS).unref();
  return { own, judge, brain: harnessRunner(own, "brain"), judges };
}
