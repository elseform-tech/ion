/** Times as ion's tools give them to ions (Plan 26 Task 3): a local day and time, and how long ago. */

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysBetween = (a: Date, b: Date) => Math.round((Date.parse(dayOf(b)) - Date.parse(dayOf(a))) / DAY_MS);

/** How far back a day is: "today", "yesterday", "3 days ago". */
function relDay(ago: number): string {
  if (ago === 0) return "today";
  if (ago === 1) return "yesterday";
  return ago > 1 ? `${ago} days ago` : "ahead";
}

/** A local time as ion's records give it: "2026-11-29 16:00 (yesterday)". */
export function whenOf(iso: string, now: Date): string {
  const t = new Date(iso);
  return `${dayOf(t)} ${pad(t.getHours())}:${pad(t.getMinutes())} (${relDay(daysBetween(t, now))})`;
}
