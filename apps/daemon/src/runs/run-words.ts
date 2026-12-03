import type { AdapterEvent } from "@ion/adapter-kit";
import { EV } from "@ion/schema";
import type { HarnessEntry } from "../adapters/registry.js";
import type { KnownAgents } from "./ready.js";

/** A run as its errors need it: its agent, and the model it was asked for. */
type RunOf = { h: HarnessEntry; args: { model?: string } };
type RunErr = { code: string; retryable: boolean; message: string };

/** What a run says when its agent isn't signed in: the same words as before a message, with its sign-in. */
export const signedOutLine = (h: HarnessEntry) => `${h.label} isn't signed in. Run: ${h.loginHint}`;

/**
 * Error codes agents give for their own sign-in, missing or expired, during a turn (Codex's and ion's fake agent's
 * `auth`, Claude Code's `authentication_failed`). Only codes: words such as "401 Unauthorized" can be a tool's or a
 * server's, not the agent's (Task 2 review I2).
 */
const SIGN_IN_CODES = new Set(["auth", "authentication_failed"]);
/**
 * How ion's adapters word a session that wouldn't start for want of a sign-in (an ACP agent's -32000, Claude Code's
 * and Codex's own checks). Seen live, 2026-11-28, Grok Build with an empty GROK_HOME: "Grok Build isn't signed in.
 * Run: grok login".
 */
const SIGNED_OUT_START = /isn't signed in/;

/**
 * Whether a session's start error, or an error event in its turn, is its agent's own sign-in (or its binary gone):
 * then ion reads that agent again (Plan 22 final review, I1: ion's own sessions too, not only chats).
 */
export function agentGone(e: { code?: unknown; message?: unknown; syscall?: unknown }): boolean {
  if (typeof e.code === "string" && SIGN_IN_CODES.has(e.code)) return true;
  if (e.code === "ENOENT" && String(e.syscall).startsWith("spawn")) return true;
  return SIGNED_OUT_START.test(String(e.message ?? ""));
}

/**
 * A session's events, with an error ion can say better in its words, and its agent read again so ion doesn't go on
 * showing it ready (Plan 22 Review Focus 1): its own sign-in, or the model it dropped (Task 2 review I1).
 */
export async function* runWords(
  events: AsyncIterable<AdapterEvent>,
  l: RunOf,
  agents?: KnownAgents,
): AsyncIterable<AdapterEvent> {
  for await (const e of events) {
    const data = e.data as RunErr;
    const said = e.type === EV.error ? turnWords(data, l) : data;
    if (said !== data) agents?.recheck(l.h.adapter.id);
    yield said === data ? e : { ...e, data: { ...data, ...said } };
  }
}

function turnWords(e: RunErr, l: RunOf): RunErr {
  if (SIGN_IN_CODES.has(e.code)) return { ...e, code: "auth", message: signedOutLine(l.h) };
  if (e.code === "model_not_found")
    return {
      ...e,
      message: `${l.args.model ?? "This model"} isn't available on ${l.h.label} — pick another`,
    };
  return e;
}

/**
 * A session that wouldn't start: its agent may be gone or signed out since ion read it, so it's read again, and ion
 * says which (Task 2 review I1: an uninstalled agent showed "spawn … ENOENT").
 */
export function startFailed(
  e: Error & { code?: unknown; syscall?: unknown },
  l: RunOf,
  agents?: KnownAgents,
): RunErr {
  if (e.code === "model_not_found") return { code: e.code, retryable: false, message: e.message };
  agents?.recheck(l.h.adapter.id);
  const failed = { code: "start", retryable: false, message: e.message };
  // Only its own binary that won't spawn: a worktree or config file that's gone keeps its words (Task 2 re-review).
  if (e.code === "ENOENT" && String(e.syscall).startsWith("spawn"))
    return {
      ...failed,
      code: "not_installed",
      message: `${l.h.label} isn't installed`,
    };
  return SIGNED_OUT_START.test(e.message) ? { ...failed, code: "auth", message: signedOutLine(l.h) } : failed;
}
