import { code, richParts, stripControl } from "@ion/schema";
/**
 * A tool call ion stopped, waiting on you: its request, what it does, why ion stopped it, its full input, and its
 * exact key (tool and input) for "Always allow".
 */
export type Blocked = {
  requestId: string;
  summary: string;
  reason: string;
  input?: string;
  key: string;
  /** The input shown was cut: "Always allow" would cover text you can't see, so it isn't offered. */
  cut?: boolean;
  /** A guess of ion's, not the judge's no (the user, 2026-11-21): "ion is wary of this". */
  wary?: true;
  /** The judge said it's missing information, not that it's risky (the user, 2026-11-21): "ion isn't sure". */
  unsure?: true;
  /** The judge gave no verdict (failed, slow): "ion couldn't decide" (task review, 2026-11-21). */
  undecided?: true;
  /** A repo's server that runs the repo's own code, before a chat starts it: asked as it is, for this chat only. */
  repo?: true;
};
export type Held = "allow" | "deny" | "timeout";

/** How long a stopped tool call waits for your answer before ion says no (the user's choice: 4 minutes). */
export const BLOCKED_WAIT_MS = 4 * 60_000;

/** How a stopped call's question read before the question box redesign (kept decisions still say it). */
const OLD_PREFIX = "Allow this? ";
const ALLOW = "Allow";
const ALWAYS_ALLOW = "Always allow";
const NO = "Don't allow";
const FOR_CHAT = "Allow for this chat";
const REPO_NO = "No";

const REPO_WHY = 600;
/** The reason ion gives, cut at a word so the question fits in about 4 lines (the user, 2026-11-30). */
const REASON = 220;

/** Where an Always holds, in its label: "in storefront", or "here" for No project. */
export const inProject = (projectId: string): string =>
  projectId && projectId !== "default" ? `in ${projectId}` : "here";

/** A repo's server that runs the repo's own code: the summary says what, its command (as text, capped) is the why. */
const repoQuestion = (b: Blocked) => ({
  question: stripControl(b.summary),
  why: stripControl(b.reason).slice(0, REPO_WHY),
  choices: [
    { label: FOR_CHAT, consequence: "It starts in this chat; another chat asks again." },
    { label: REPO_NO, consequence: "This chat goes on without it." },
  ],
});

/**
 * Whether the input says more than the question's title: not when it's only the command the title already shows,
 * with at most the agent's description of it (tour, final review, 2026-11-21: raw JSON followed the reason). Any other
 * field (a timeout, running in the background) and a cut input always show: "Always allow" covers them.
 */
function addsToTitle(b: Blocked): boolean {
  if (!b.input) return false;
  try {
    const o = JSON.parse(b.input) as Record<string, unknown>;
    const extra = Object.keys(o ?? {}).filter((k) => k !== "command" && k !== "description");
    return o?.command !== b.summary || extra.length > 0;
  } catch {
    return true;
  }
}

/** What you're asked about a stopped tool call (or a repo's server about to start), in `projectId`. */
export const blockedQuestion = (b: Blocked, projectId = "") =>
  b.repo ? repoQuestion(b) : callQuestion(b, projectId);

/** Why ion asks, in plain words: its own guess, the judge unsure, or the judge's no. */
const whyWord = (b: Blocked) => {
  if (b.wary) return "ion is wary of this";
  if (b.undecided) return "ion couldn't decide";
  return b.unsure ? "ion isn't sure" : "ion thinks this is risky";
};

/** A reason cut at a word to fit, with a full stop. */
function fit(reason: string): string {
  const r = reason.trim().replace(/\s+/g, " ");
  const cut =
    r.length > REASON ? `${r.slice(0, r.lastIndexOf(" ", REASON - 1) + 1 || REASON).trimEnd()}…` : r;
  return /[.!?…]$/.test(cut) ? cut : `${cut}.`;
}

/** Why, then the reason; a reason that already says ion couldn't decide is said once (final review, 2026-11-22). */
const whyLine = (b: Blocked) =>
  fit(b.undecided && b.reason.startsWith("ion couldn't decide") ? b.reason : `${whyWord(b)}: ${b.reason}`);

/**
 * The question box redesign (the user, 2026-11-30): the action in a pill and ion's reason, in about 4 lines; the
 * input under it only when it says more. Each option says what it does: Allow (this time), Always allow in the
 * project (this exact action; not for a cut input: you don't see all of it), Don't allow.
 */
const callQuestion = (b: Blocked, projectId: string) => {
  const input = addsToTitle(b) ? b.input : undefined;
  return {
    question: `Allow ${code(b.summary)}? ${whyLine(b)}`,
    ...(input ? { why: input } : {}),
    choices: [
      { label: ALLOW, consequence: "It runs this time; ion asks again next time." },
      ...(b.cut
        ? []
        : [
            {
              label: `${ALWAYS_ALLOW} ${inProject(projectId)}`,
              consequence: "This exact action runs without asking from now on.",
            },
          ]),
      { label: NO, consequence: "The agent is told no and works around it." },
    ],
  };
};

/** The action a blocked question is about, from its question (as asked now, or before the redesign). */
export function actionOf(question: string): string {
  if (question.startsWith(OLD_PREFIX)) return question.slice(OLD_PREFIX.length);
  const [first, pill] = richParts(question);
  return first?.kind === "text" && first.text === "Allow " && pill?.kind === "code" ? pill.text : question;
}

/**
 * Your answer to a stopped call, by the label you picked and whether you kept it (Always allow, or Remember from the
 * CLI): whether it runs, how far the answer reaches (null: not kept), and whether it's remembered for this exact action
 * in this project. Your own words aren't a yes; they're sent to the agent as you said them, and never remembered.
 */
export function blockedAnswer(
  label: string,
  custom: boolean,
  remember = false,
): { allow: boolean; scope: "chat" | "project" | null; remember: boolean } {
  if (custom) return { allow: false, scope: "chat", remember: false };
  if (label.startsWith(ALWAYS_ALLOW)) return { allow: true, scope: "project", remember: true };
  if (label === ALLOW || label === FOR_CHAT)
    return remember ? { allow: true, scope: "project", remember } : { allow: true, scope: null, remember };
  return { allow: false, scope: remember ? "project" : "chat", remember };
}

/** Tool calls waiting on your answer, each released once: by your answer, or with "timeout" after the wait. */
export class Holds {
  private readonly waiting = new Map<string, (h: Held) => void>();

  constructor(private readonly waitMs: number) {}

  hold(needId: string): Promise<Held> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.release(needId, "timeout"), this.waitMs);
      this.waiting.set(needId, (h) => {
        clearTimeout(timer);
        resolve(h);
      });
    });
  }

  /** Whether a call still waits for this answer (not yet answered, nor past the wait). */
  waits(needId: string): boolean {
    return this.waiting.has(needId);
  }

  /** True when a call was still waiting for this answer. */
  release(needId: string, h: Held): boolean {
    const r = this.waiting.get(needId);
    this.waiting.delete(needId);
    r?.(h);
    return Boolean(r);
  }
}
