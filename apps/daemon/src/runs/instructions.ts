export const githubUnavailable =
  "Ion's GitHub connection is unavailable for this turn. Do not use a native app or another account. For a lookup, stop without searching for skills or installing anything. Explain the limitation in your own words and point to Settings → Connected Apps → Installed. Do not guess the cause.";

export const githubReads =
  "Answer GitHub lookups directly. Ion provides the github server this turn. Use it for a fresh read even if a different connector was blocked earlier. In Codex select mcp__github__search_repositories or mcp__github__get_me, never the codex_apps equivalent. Respect explicit connector restrictions. If search_tool is available, discover the GitHub tool first. If still connecting, retry discovery once before reporting a blocker. For a named owner, including a follow-up, call github search_repositories once with perPage 1. Keep an explicit org:<owner> or user:<owner> filter, otherwise default to user:<owner>. Use get_me first only for my own repositories. Never switch connectors on failure. Give just the total_count if complete. If blocked, explain what you tried and why it failed in your own words. Never paste an internal verdict as the answer. Never delegate a lookup or search local records for it.";

/** Where to look in ion's memory: the index is named only when the session's first message holds it. */
const memoryLine = (index: boolean) =>
  index
    ? "Look in ion's memory (its index is at the top of your first message; memory_search, memory_read) before asking"
    : "Look in ion's memory (memory_search, memory_read) before asking";

/** What a run with memory is told of it: where to look, how to keep a file, and when to add a to-do. */
const memoryLines = (index: boolean) => [
  memoryLine(index),
  "the user something you may already know.",
  "Keep one topic per memory file; update a file (memory_read, then memory_write with its hash as expect) rather than adding a near-copy.",
  "With memory_write, write what the next chat in this project should know.",
  'When the user clearly asks for something to be done later ("remind me to…", "later we need to…"), add a to-do:',
  'memory_write with type todo and scope "project" (due as YYYY-MM-DD when a day is given), then say it in one line:',
  '"Added to <project>\'s to-dos: <what> (<day>)". You may never add one nobody asked for, and never mark one done: the user does.',
];

/**
 * What ion tells every run that has ion's tools. Agents otherwise write a question into their reply (which ends the
 * run with nothing for you to answer) or use their own question card (which nobody can answer here). `index`: this
 * session's first message starts with ion's memory index. `memory`: false when its memory is off (the user,
 * 2026-11-23): not a word of it.
 */
export const ionInstructions = (o: {
  index: boolean;
  github?: boolean;
  githubReserved?: boolean;
  memory?: boolean;
}): string =>
  [
    "You're running under ion, which shows your work to the user in its own app.",
    "MUST stay within the brief. If a material detail is unclear, check decisions and ask once via ion. Never guess or bypass approval. Verify changes. Cite changed paths, the exact check command and its result. Report gaps.",
    "When you need the user to decide something, call ion's ask tool (one question, 2 to 4 choices) and end your turn:",
    "the user only sees a question asked with that tool. Never put a question for the user in your reply text, and",
    "never use your own question or plan-approval tools: nobody can answer them here.",
    ...(o.github ? [githubReads] : []),
    ...(!o.github && o.githubReserved ? [githubUnavailable] : []),
    ...(o.memory === false ? [] : memoryLines(o.index)),
    "When you need several read-only lookups, chain them into one command with && rather than one call each.",
    "Never put a key in a command. For app creation, check connected_app first. Stage and verify disabled parts. Ask for review in Connected Apps, never for secrets in chat.",
  ].join(" ");
