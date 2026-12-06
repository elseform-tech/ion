import type { Caller } from "../subagents/index.js";
import { homedir } from "node:os";
import { realForms, type RunSandbox } from "@ion/adapter-kit";
import type { Judge } from "../access/judge.js";
import {
  decideBlocked,
  type RunAt,
  reportPaths,
  type SandboxReport,
  watchTag,
} from "../needs/blocked-watch.js";

export type { RunAt };

import type { ItemsWhere } from "../needs/blocked.js";
import { SandboxAsks } from "../needs/sandbox-asks.js";
import type { NeedsService } from "../needs/service.js";
import type { Sign } from "../secrets/consent-key.js";
import type { Db, EventStore } from "../store/index.js";
import { denialReader } from "../workspace/denials.js";
import { agentConfigs, agentHousekeeping, ionDenied, ionHousekeeping, machineSandbox } from "./sandbox.js";

/** Where ion's sandbox decisions look: your home, ion's folders and every agent's config, by their real paths too. */
function itemsWhere(o: { dataDir: string; configFile: string }): ItemsWhere {
  const all = (ps: string[]) => [...new Set(ps.flatMap(realForms))];
  return {
    home: homedir(),
    ion: all(ionDenied(o)),
    noWrite: all(agentConfigs("")),
    quiet: agentHousekeeping(),
    silent: ionHousekeeping(o),
  };
}

/**
 * ion's sandbox decisions (the user, 2026-11-29): one for every hook, server and agent's run, decided by whoever
 * approved the call (Auto's judge, or Full), else asked. Where the OS reports denials (macOS, Seatbelt), the report
 * that feeds them; elsewhere none (Linux keeps #62's two steps). `runs` is filled in once the run manager exists.
 */
export function sandboxDecisions(
  d: { store: EventStore; db: Db; needs: NeedsService; sign: Sign; judge: Judge },
  opts: { dataDir: string; configFile: string },
  runs: { at?: (runId: string) => RunAt | null },
): {
  asks: SandboxAsks;
  report?: SandboxReport;
  runAt: (runId: string) => RunAt | null;
  stop: () => Promise<void>;
} {
  const where = itemsWhere(opts);
  const asks = SandboxAsks.at({ ...d, dataDir: opts.dataDir, where });
  const runAt = (runId: string) => runs.at?.(runId) ?? null;
  const denials = denialReader(machineSandbox());
  const shutdown = new AbortController();
  return {
    asks,
    runAt,
    stop: async () => {
      shutdown.abort();
      await denials?.stop();
    },
    ...(denials
      ? { report: { denials, asks, where, at: runAt, store: d.store, shutdown: shutdown.signal } }
      : {}),
  };
}

/**
 * An agent's run in ion's sandbox, reported (the user, 2026-11-29): its tag for this run and what's allowed it in this
 * chat (from your Always, or an earlier allow in the chat), and what's blocked while it runs heard and decided with the
 * step it was on. What's allowed reaches its next run (its process's sandbox is fixed once it starts).
 */
export async function agentReport(
  r: SandboxReport | undefined,
  l: {
    chatId: string;
    runId: string;
    projectId: string;
    harness: string;
    label: string;
    sandbox?: RunSandbox;
    sandboxed?: boolean;
  },
): Promise<{ sandbox?: RunSandbox; blockedWatch?: { end(): Promise<void> } }> {
  if (!r || !l.sandboxed || l.sandbox?.kind !== "seatbelt") return {};
  const thing = {
    key: `agent:${l.harness}@${l.projectId}`,
    hash: l.harness,
    name: l.label,
    kind: "agent" as const,
  };
  const p = await reportPaths(r, thing, l.chatId, l.runId);
  const watch = watchTag(r.denials, p.tag, (ds) => void decideBlocked(r, thing, ds, l), 500);
  return {
    sandbox: { ...l.sandbox, paths: { ...l.sandbox.paths, tag: p.tag, allow: p.allow } },
    blockedWatch: watch,
  };
}

/** A run as ion's sandbox decisions see it: its chat, project, access and your request; null once it ended. */
export const runAtOf = (
  runId: string,
  l?: { chatId: string; projectId: string; access: "auto" | "full"; request: string },
): RunAt | null =>
  l ? { chatId: l.chatId, runId, projectId: l.projectId, access: l.access, request: l.request } : null;

/** What of a launch a subagent's run needs (Plan 27). */
type LaunchOf = {
  h: { adapter: { id: string } };
  args: { model?: string; effort?: Caller["effort"] };
  cwd: string;
  chatId: string;
  projectId: string;
};

/** A going chat run as a subagent's caller: its agent, model, effort, folder, chat and project; null once it ended. */
export function callerOfLaunch(l: LaunchOf | undefined): Caller | null {
  if (!l) return null;
  const { chatId, projectId, cwd } = l;
  return {
    harness: l.h.adapter.id,
    model: l.args.model ?? null,
    effort: l.args.effort ?? null,
    cwd,
    chatId,
    projectId,
  };
}
