/**
 * A short line diff for reviewing a changed part (Plan 24 Task 6): "-" lines gone, "+" lines new, two lines of context
 * around each change, "…" between. Plain text only; a file too long to compare says so.
 */

const MAX_LINES = 2000;
const CONTEXT = 2;
/** The most lines one file's diff shows. */
const SHOWN = 200;

type Op = { t: " " | "-" | "+"; line: string };

/** The longest common subsequence's lengths from each pair of positions on. */
function table(a: string[], b: string[]): Uint16Array[] {
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  return lcs;
}

/** What comes next walking the table back: a line in both, one added, or one removed. */
function next(a: string[], b: string[], lcs: Uint16Array[], at: [number, number]): Op["t"] {
  const [i, j] = at;
  if (i < a.length && j < b.length && a[i] === b[j]) return " ";
  // A line gone comes before the line that replaces it.
  if (j >= b.length) return "-";
  return i < a.length && lcs[i + 1]![j]! >= lcs[i]![j + 1]! ? "-" : "+";
}

/** The table walked back into ops. */
function ops(a: string[], b: string[]): Op[] {
  const lcs = table(a, b);
  const out: Op[] = [];
  const at: [number, number] = [0, 0];
  while (at[0] < a.length || at[1] < b.length) {
    const t = next(a, b, lcs, at);
    out.push({ t, line: (t === "+" ? b[at[1]] : a[at[0]]) ?? "" });
    if (t !== "+") at[0]++;
    if (t !== "-") at[1]++;
  }
  return out;
}

/** Only the changes and their context. */
function trimmed(all: Op[]): string[] {
  const near = all.map((_o, k) =>
    all.slice(Math.max(0, k - CONTEXT), k + CONTEXT + 1).some((x) => x.t !== " "),
  );
  const lines: string[] = [];
  let gap = false;
  all.forEach((o, k) => {
    if (!near[k]) {
      gap = lines.length > 0;
      return;
    }
    if (gap) lines.push("…");
    gap = false;
    lines.push(`${o.t}${o.line}`);
  });
  return lines;
}

/** The diff from `before` to `after` (either may be null: a file added or removed). */
export function lineDiff(before: string | null, after: string | null): string {
  const a = before === null ? [] : before.split("\n");
  const b = after === null ? [] : after.split("\n");
  if (a.length > MAX_LINES || b.length > MAX_LINES) return "(too long to compare)";
  const lines = trimmed(ops(a, b));
  const more = lines.length - SHOWN;
  return [...lines.slice(0, SHOWN), ...(more > 0 ? [`… ${more} more lines`] : [])].join("\n");
}
