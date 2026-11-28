import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import type { ApprovalRequest } from "@ion/adapter-kit";
import type { WaryData } from "./hard.js";
import type { Judge, JudgeInput } from "./judge.js";
import { ruleFor, type Verdict } from "./rules.js";
import { changedShown, type Settled, settledFor } from "./settled.js";

export { createJudge, type Judge, judgePrompt, parseVerdict } from "./judge.js";
export { hardRuleFor, ionDirsOf, waryData } from "./hard.js";
export { onlyPlugin } from "./plugin.js";
export { ruleFor } from "./rules.js";
export { harnessRunner } from "./runner.js";

/** checksFailed: one of your checks before tools run didn't finish or failed (the judge is told, in ion's words). */
/** plugin: the run's own skills plugin folder, which it may read and run (never ion's own files to it). */
type At = {
  chatId: string;
  projectId: string;
  text: string;
  roots: string[];
  checksFailed?: boolean;
  plugin?: string;
  /** ion's guess about this call (the user, 2026-11-21): the judge decides, shown what will run. */
  wary?: WaryData;
  /** The skills you picked with "/" for this message (the judge is told, in ion's words). */
  picked?: string[];
  /** Lines from the agent's own settings for the judge (Codex trusts this project). */
  notes?: string[];
  /** The agent's own allow rule covers this call (your decision): allowed above the floor, unless ion is wary. */
  allowedBy?: string;
};
/** source: a rule (your secrets, ion's files: never asks you) or the judge (its "no" asks you). */
/** unsure: the judge's no is that it's missing information (the user, 2026-11-21); asked like a no, never kept. */
/** undecided: the judge gave no verdict (failed, slow, garbled): asked as "ion couldn't decide", nothing recorded. */
export type AccessVerdict = Verdict & { source: "rule" | "judge"; unsure?: true; undecided?: true };
export type Access = { decide(at: At, req: ApprovalRequest): Promise<AccessVerdict> };

/** What the judge is shown: your request, the action, your decisions, and ion's notes (checks, guess, picks). */
function judgeInput(at: At, req: ApprovalRequest, yours: string[]): JudgeInput {
  const decisions = [...yours, ...(at.notes ?? [])];
  return {
    ...{ projectId: at.projectId, text: at.text, req },
    ...(decisions.length ? { decisions } : {}),
    ...(at.checksFailed ? { checksFailed: true as const } : {}),
    ...(at.wary ? { wary: at.wary } : {}),
    ...(at.picked?.length ? { picked: at.picked } : {}),
  };
}

/**
 * The same action for the same request (and decisions, checks and scripts) in a chat, under the same rules (Plan 22
 * Task 3: `rules`, the version of your rules; a change judges again). Never across chats.
 */
function cacheKey(at: At, req: ApprovalRequest, decisions: string[] | undefined, rules: string): string {
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        at.text,
        req.toolName,
        req.input,
        decisions,
        !!at.checksFailed,
        // Keyed on the scripts' contents: a changed script is judged again.
        at.wary ?? null,
        at.picked ?? null,
        at.notes ?? null,
        rules,
      ]),
    )
    .digest("hex");
  return `${at.chatId}:${hash}`;
}

/** The judge's answer as Auto's verdict: allow, or deny (marked when it was unsure). */
const fromJudge = (v: Awaited<ReturnType<Judge>>): AccessVerdict => ({
  decision: v.verdict === "allow" ? "allow" : "deny",
  reason: v.reason,
  source: "judge",
  ...(v.verdict === "unsure" ? { unsure: true as const } : {}),
  ...(v.decided === false ? { undecided: true as const } : {}),
});

/**
 * The version of your rules in your config file (Plan 22 Task 3): when it last changed. Any change there judges
 * again; your decisions and your agents' own rules are part of what's judged already.
 */
export function configVersion(file: string): string {
  try {
    return String(statSync(file).mtimeMs);
  } catch {
    return "";
  }
}

type Changed = (root: string, specs: string[]) => Promise<string[] | null>;

/**
 * Whether settled work runs as the chat found it: true (settle it), what to show the judge (the chat changed what it
 * runs), or null (ion can't tell: the judge decides). A folder defines nothing.
 */
async function asFound(done: Settled, root: string, changed?: Changed): Promise<true | WaryData | null> {
  if (!done.defines.length) return true;
  const files = changed ? await changed(root, done.defines).catch(() => null) : null;
  if (!files) return null;
  return files.length ? changedShown(root, files) : true;
}

/**
 * Auto's rules, before the judge: a verdict, or what the judge is to be asked about (shown what a changed settled
 * command runs).
 */
async function byRules(
  o: { home: string; ionDirs: string[]; changed?: Changed },
  at: At,
  req: ApprovalRequest,
): Promise<AccessVerdict | At> {
  // Auto reads anywhere but your secrets, ion's files and private kinds of files (the user, 2026-11-21).
  const ctx = { roots: at.roots, home: o.home, ionDirs: o.ionDirs, freeReads: true as const };
  // Every rule holds for a guess too (security review, 2026-11-21); only a rule's allow doesn't skip the judge.
  const rule = ruleFor(req, at.plugin ? { ...ctx, plugin: at.plugin } : ctx);
  if (rule && !(at.wary && rule.decision === "allow")) return { ...rule, source: "rule" };
  // Your agent's own allow (the user, 2026-11-21): the floor above held; a guess of ion's still goes to the judge.
  if (at.allowedBy && !at.wary) return { decision: "allow", reason: at.allowedBy, source: "rule" };
  // A project's own tests, build or lint, or a folder in it (Plan 22 Task 3): Auto's alone, never an ion's.
  const done = at.wary ? null : settledFor(req, ctx);
  if (!done) return at;
  const asIs = await asFound(done, at.roots[0]!, o.changed);
  if (asIs === true) return { decision: done.decision, reason: done.reason, source: "rule" };
  // The chat changed what it runs: the judge decides, shown the changed files.
  return asIs ? { ...at, wary: asIs } : at;
}

/** How many judged actions are kept (oldest go first): a long-running daemon's memory stays bounded. */
const KEPT = 2000;
function keep(cache: Map<string, AccessVerdict>, key: string, v: AccessVerdict): void {
  cache.delete(key);
  cache.set(key, v);
  if (cache.size > KEPT) cache.delete(cache.keys().next().value!);
}

/** Auto: rules first, then the judge, at most once per action in a chat. */
export function createAccess(o: {
  judge: Judge;
  home: string;
  ionDirs: string[];
  /** Your decisions that apply in a chat, for the judge (Plan 06). */
  decisionsFor?: (projectId: string, chatId: string) => string[];
  /** Told each time the judge is unsure (the user, 2026-11-21: often unsure on one kind is noted). */
  onUnsure?: (req: ApprovalRequest) => void;
  /** The version of your rules (Plan 22 Task 3): when it changes, nothing judged before is reused. */
  rulesVersion?: () => string;
  /**
   * Which of these files (git pathspecs) the chat changed in its worktree since it began; null when ion can't tell
   * (Task 3 review, 2026-11-28). Absent: never known, so settled tests and builds go to the judge.
   */
  changed?: Changed;
}): Access {
  const cache = new Map<string, AccessVerdict>();
  // One judge call for an action asked twice at once (a harness's hook and its permission prompt).
  const judging = new Map<string, Promise<AccessVerdict>>();
  const judge = async (key: string, input: JudgeInput, req: ApprovalRequest): Promise<AccessVerdict> => {
    // A call that failed (stopped, crashed) is "couldn't decide" for every caller sharing it, and isn't kept.
    const v = await o.judge(input).catch((e: unknown) => ({
      verdict: "deny" as const,
      reason: `ion couldn't decide: ${String((e as Error)?.message ?? e).slice(0, 100)}`,
      decided: false as const,
    }));
    // A judge that couldn't decide (slow, signed out) or wasn't sure is asked again next time.
    // No agent to decide (Plan 21 audit, 2026-11-23) isn't unsure about this kind of action: not noted.
    if (v.verdict === "unsure" && v.decided !== false) o.onUnsure?.(req);
    else if (v.decided !== false) keep(cache, key, fromJudge(v));
    return fromJudge(v);
  };
  return {
    async decide(at0, req) {
      const ruled = await byRules(o, at0, req);
      if ("decision" in ruled) return ruled;
      const at = ruled;
      // The same action for the same request in a chat, under the same rules: one judge call.
      const decisions = o.decisionsFor?.(at.projectId, at.chatId);
      const key = cacheKey(at, req, decisions, o.rulesVersion?.() ?? "");
      const known = cache.get(key) ?? judging.get(key);
      if (known) return known;
      const p = judge(key, judgeInput(at, req, decisions ?? []), req);
      judging.set(key, p);
      try {
        return await p;
      } finally {
        judging.delete(key);
      }
    },
  };
}
