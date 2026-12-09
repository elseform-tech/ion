import type { PluginRunState } from "./plugin-runs.js";
import { type AdapterEvent, jitterDelay, withJitterAbove } from "@ion/adapter-kit";
import { EV } from "@ion/schema";
import type { EventStore } from "../store/index.js";
export type Effort = "low" | "medium" | "high" | "max";
export type RunError = {
  code: string;
  retryable: boolean;
  message: string;
  retryAfterS?: number;
  /** The agent's usage limit (and its reset, when it said). */
  limit?: { resetsAt?: string };
};
export type RetryState = { tries: number; effortRetried: boolean; effort: Effort | null };
export type Retry = { attempt: number; delayS: number; reason: string; effort: Effort | null };

/** At most 4 tries in all for transient failures. */
export const MAX_TRIES = 4;
/** A retry holds a worker slot, so stop rather than hold it beyond a full stall window. */
const MAX_RETRY_WAIT_S = 15 * 60;
const LEVELS: Effort[] = ["low", "medium", "high", "max"];
/** Failures more effort can't fix: the account, the limit, or the model itself. */
const NOT_EFFORT = new Set([
  "usage_limit",
  "billing_error",
  // A sign-in that's missing or expired (ion's word for it, Codex's): Plan 22 Task 2.
  "auth",
  "authentication_failed",
  "oauth_org_not_allowed",
  "account_on_hold",
  "verification_required",
  "model_not_found",
  "cloud_credential_error",
  "invalid_request",
  // Claude Code's own caps: more effort spends more, it doesn't fit in less.
  "error_max_budget_usd",
  "error_max_turns",
]);

/**
 * Full jitter for ordinary retries. A provider's retry-after is a minimum, with up to 20% added jitter.
 */
export function backoffDelay(attempt: number, random: () => number, retryAfterS?: number): number {
  if (retryAfterS !== undefined && Number.isFinite(retryAfterS)) {
    const wait = Math.max(0, retryAfterS);
    const cap = wait <= 120 ? 120 : Math.max(wait, MAX_RETRY_WAIT_S);
    return withJitterAbove(wait, random, cap);
  }
  return jitterDelay(attempt, { baseMs: 2, capMs: 120, random });
}

/** One level up; null when already at max. No effort set counts as the harness default, and goes to high. */
export function nextEffort(e: Effort | null): Effort | null {
  if (e === null) return "high";
  return LEVELS[LEVELS.indexOf(e) + 1] ?? null;
}

/**
 * What to do after a failed try: transient errors back off (up to MAX_TRIES tries), a real failure gets one
 * retry at the next effort level, anything else (an agent's usage limit among them) stops (null).
 */
export function retryPlan(s: RetryState, err: RunError | null, random: () => number): Retry | null {
  // An agent at its limit isn't tried again in place: the usage view marks it limited until its reset.
  if (!err || err.limit) return null;
  if (err.retryable) {
    if (s.tries >= MAX_TRIES) return null;
    const delayS = backoffDelay(s.tries, random, err.retryAfterS);
    if (delayS > MAX_RETRY_WAIT_S) return null;
    return {
      attempt: s.tries,
      delayS,
      reason: err.message,
      effort: s.effort,
    };
  }
  const effort = nextEffort(s.effort);
  if (s.effortRetried || !effort || NOT_EFFORT.has(err.code)) return null;
  return { attempt: s.tries, delayS: 0, reason: err.message, effort };
}

/** How a try ended: the harness's status, and its error if any. */
export type TryEnd = { status: string; error: RunError | null };

/**
 * Notes how a try ends; false for the events the daemon keeps back: the harness's run.finished (whether the run
 * ends or retries is decided above) and a refused resume (ion retries with the history instead).
 */
export function keep(e: AdapterEvent, end: TryEnd): boolean {
  if (e.type === EV.runFinished) {
    end.status = String((e.data as { status: string }).status);
    return false;
  }
  if (e.type !== EV.error) return true;
  end.error = e.data as RunError;
  return end.error.code !== "resume_failed";
}

/** A run between its tries: whether it was interrupted, and how to cut a retry's wait short. */
export type Between = {
  chatId: string;
  interrupt: boolean;
  wake?: () => void;
  /** The chat's session resumed but then failed for real: later tries start a new session with the history. */
  noResume?: boolean;
  /** The chat said "Started fresh with a summary" for this run (once). */
  summarized?: boolean;
  /** What its plugins' hooks gave it (Plan 24 Task 4). */
  plugins?: PluginRunState;
  /** The run has ended (its run.finished is stored): ion stopping leaves it alone. */
  ended?: boolean;
};

/**
 * Whether a try that ended this way is retried; if so, records run.retrying and updates the run's effort (`state`).
 */
export function planRetry(
  store: Pick<EventStore, "append">,
  r: { chatId: string; runId: string; state: RetryState; end: TryEnd; b: Between },
  random: () => number,
): Retry | null {
  if (r.end.status !== "failed" || r.b.interrupt) return null;
  const retry = retryPlan(r.state, r.end.error, random);
  if (!retry) return null;
  if (retry.effort !== r.state.effort) r.state.effortRetried = true;
  r.state.effort = retry.effort;
  store.append({ chatId: r.chatId, runId: r.runId, origin: "daemon", type: EV.runRetrying, data: retry });
  return retry;
}

/** Waits a retry's delay; false if interrupted (or ion stopped) meanwhile. */
export function pause(b: Between, delayS: number, stopping: boolean): Promise<boolean> {
  if (b.interrupt || stopping) return Promise.resolve(false);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(true), Math.ceil(delayS * 1000));
    b.wake = () => {
      clearTimeout(t);
      resolve(false);
    };
  });
}
