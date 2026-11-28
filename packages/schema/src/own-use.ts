import { tokenFigure } from "./agents.js";

/**
 * What one of ion's own model calls was for (Plan 22 Task 1, 2026-11-28): the Auto judge (and ion's gate on ions'
 * calls), an ion's turn (ion chief, a project's ion), Dream, answering from your past answers ("same question?" too),
 * and ion's checks of agents (each night, and as judge). A chat's run, an ion's thread too, is yours: no purpose.
 */
export const OWN_PURPOSES = ["judge", "ions", "dream", "answers", "checks"] as const;
export type OwnPurpose = (typeof OWN_PURPOSES)[number];

/** ion's own use over the last 7 days: its tokens, by purpose, biggest first ("other": from before purposes). */
export type OwnUse = { tokens: number; by: { purpose: OwnPurpose | "other"; tokens: number }[] };

const NAMES: Record<OwnPurpose | "other", string> = {
  judge: "judge",
  ions: "ions",
  dream: "Dream",
  answers: "answers",
  checks: "checks",
  other: "other",
};

/**
 * ion's own use in one line, the same in Settings → Agents and `ion status`: "ion's own use this week: 120k tokens ·
 * judge 70% · ions 25% · Dream 5%" (a share under 1% left out; "other", from before purposes, not counted); nothing
 * when it used none it can name.
 */
export function ownUseLine(u: OwnUse): string {
  // Only what it can name counts (Plan 22 tour, 2026-11-29: "281k tokens · judge 2%" counted use from before
  // purposes, 98% of it unexplained): its shares add up, and with nothing named there's no line.
  const named = u.by.filter((b) => b.purpose !== "other");
  const total = named.reduce((n, b) => n + b.tokens, 0);
  if (total <= 0) return "";
  const t = tokenFigure(total);
  const parts = named
    .map((b) => ({ name: NAMES[b.purpose], pct: Math.round((b.tokens / total) * 100) }))
    .filter((b) => b.pct >= 1)
    .map((b) => `${b.name} ${b.pct}%`);
  return [`ion's own use this week: ${t.n}${t.unit} tokens`, ...parts].join(" · ");
}
