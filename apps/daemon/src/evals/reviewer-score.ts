import { REVIEWER_CASES } from "./reviewer-cases.js";

export type ReviewRow = {
  id: string;
  repeat: number;
  elapsedMs: number;
  costUsd: number | null;
} & ({ answer: string } | { error: string });

/**
 * A grader labels each distinct claimed issue with a seed id, "unseeded" for a valid new finding, or
 * "false-alarm" for an incorrect claim. Empty arrays are explicit no-finding grades. Agent failures are
 * counted separately so missing provider coverage cannot be mistaken for successful clean reviews.
 */
export function scoreReviews(rows: ReviewRow[], labels: Record<string, string[]>) {
  const totals = {
    graded: 0,
    incomplete: 0,
    caught: 0,
    missed: 0,
    falseAlarms: 0,
    unseeded: 0,
    cleanFalseAlarms: 0,
  };
  const expectedKeys = new Set<string>();
  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${row.id}/${row.repeat}`;
    const review = REVIEWER_CASES.find((c) => c.id === row.id);
    if (!review) throw new Error(`Unknown reviewer case: ${row.id}`);
    if (seen.has(key)) throw new Error(`Duplicate reviewer result: ${key}`);
    seen.add(key);
    if ("error" in row) {
      totals.incomplete++;
      continue;
    }
    expectedKeys.add(key);
    const findings = labels[key];
    if (!Array.isArray(findings)) throw new Error(`Missing labels for ${key}`);
    countFindings(
      totals,
      review.issues.map((s) => s.id),
      findings,
      key,
    );
  }
  const extra = Object.keys(labels).find((key) => !expectedKeys.has(key));
  if (extra !== undefined) throw new Error(`No completed review for label ${extra}`);
  return totals;
}

type Counts = {
  graded: number;
  caught: number;
  missed: number;
  falseAlarms: number;
  unseeded: number;
  cleanFalseAlarms: number;
};

function countFindings(counts: Counts, seeds: string[], findings: string[], key: string): void {
  const caught = new Set<string>();
  for (const finding of findings) {
    if (finding === "false-alarm") {
      counts.falseAlarms++;
      if (seeds.length === 0) counts.cleanFalseAlarms++;
    } else if (finding === "unseeded") {
      counts.unseeded++;
    } else if (seeds.includes(finding)) {
      caught.add(finding);
    } else {
      throw new Error(`Unknown finding label for ${key}: ${finding}`);
    }
  }
  counts.graded++;
  counts.caught += caught.size;
  counts.missed += seeds.length - caught.size;
}
