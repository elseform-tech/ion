import type { ThreadPicks } from "../mcp/ion-start-thread.js";

/** The skills and servers picked, only the ones there are (at most 10 each, short names). */
export function picksOf(p: ThreadPicks): ThreadPicks {
  const names = (xs?: string[]) =>
    (xs ?? [])
      .filter((x) => typeof x === "string" && x)
      .slice(0, 10)
      .map((x) => x.slice(0, 100));
  const skills = names(p.skills);
  const mentions = names(p.mentions);
  return { ...(skills.length ? { skills } : {}), ...(mentions.length ? { mentions } : {}) };
}

/** What you picked with "/" and "@", told to the ion: read a skill and follow it, or pass it on to a thread. */
export function pickLines(p: ThreadPicks): string {
  const { skills = [], mentions = [] } = picksOf(p);
  return [
    ...skills.map(
      (s) =>
        `The user picked the skill ${JSON.stringify(s)}: read its instructions with tools and follow them yourself, or name it in start_thread's skills so the chat uses it.`,
    ),
    ...mentions.map(
      (m) =>
        `The user picked the connection ${JSON.stringify(m)}: use its tools that only look things up, or name it in start_thread's mentions.`,
    ),
  ].join("\n");
}
