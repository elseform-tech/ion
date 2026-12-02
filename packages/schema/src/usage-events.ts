import { z } from "zod";
import { OWN_PURPOSES } from "./own-use.js";

/** A count of tokens. */
const tokens = z.number().int().min(0);

/** One of an agent's rate-limit windows: its name ("5 h", "week"), how much is used, and when it resets. */
const UsageWindowSchema = z.object({
  name: z.string().min(1).max(40),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.iso.datetime().nullable(),
  model: z.string().min(1).max(200).optional(),
  provider: z.string().min(1).max(100).optional(),
  status: z.literal("limited").optional(),
});

/** What an agent reported a run used (Plan 20): tokens, cost, its rate-limit windows. */
export const usageEventSchemas = {
  "usage.read": z.object({
    harness: z.string().min(1).max(80),
    windows: z.array(UsageWindowSchema).max(20),
    billing: z.enum(["subscription", "api", "free"]).optional(),
    plan: z.string().min(1).max(80).optional(),
    limitedUntil: z.iso.datetime().nullable().optional(),
  }),
  "usage.reported": z.object({
    model: z.string(),
    inputTokens: tokens,
    outputTokens: tokens,
    /**
     * Every token the run processed: its input with the cached context it read and wrote, and its output. Absent
     * when the agent's count is known to be partial (opencode's covers only a turn's last step): no token estimate.
     */
    totalTokens: tokens.optional(),
    costUsd: z.number().min(0).nullable().optional(),
    /**
     * The session's running cost, from an agent that reports that rather than the run's (opencode): the next run
     * on the session reports its own as the difference (Plan 24 live check, 2026-11-29).
     */
    sessionCostUsd: z.number().min(0).optional(),
    /** The session that total is of, for usage outside a chat's run (an ion's turn): ion stamps it. */
    sessionId: z.string().min(1).optional(),
    /**
     * The agent's own rate-limit windows, as it reported them with this run (Codex's, Claude's): absent when it
     * reports none, so a gauge it stopped reporting goes away (docs/research/usage-signals.md).
     */
    windows: z.array(UsageWindowSchema).max(8).optional(),
    /** The agent, for usage outside a chat's run (an ion's turn, the judge): ion stamps it. */
    harness: z.string().optional(),
    /** What ion's own call was for (the judge, an ion's turn, Dream…): ion stamps it. A chat's run has none. */
    purpose: z.enum(OWN_PURPOSES).optional(),
  }),
};
