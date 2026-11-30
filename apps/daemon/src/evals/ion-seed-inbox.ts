import type { PmChat, PmRun } from "./ion-seed-pm.js";

const run = (o: PmRun): PmRun => o;

/**
 * Questions waiting on you across projects, of every kind ion has (Plan 26 inbox, the user 2026-11-30): an Auto
 * approval, a sandbox ask, ion's limit question, and a question a project's ion passed on (the agent's own question is
 * the live cart drawer chat).
 */
export const INBOX_CHATS: PmChat[] = [
  {
    ...{
      projectId: "payments-api",
      title: "Publish the payments SDK",
      ask: "Publish the payments SDK to npm.",
    },
    runs: [
      run({ daysAgo: 0, hour: 9, status: "done", harness: "opencode", costUsd: 0.04, tokens: [5_000, 200] }),
    ],
    byIon: true,
    need: { summary: "Allow `npm publish` for the payments SDK?", choices: ["Allow", "Deny"] },
  },
  {
    ...{
      projectId: "docs",
      title: "Run the docs link checker hook",
      ask: "Run the link checker over the docs.",
    },
    runs: [
      run({ daysAgo: 0, hour: 8, status: "done", harness: "opencode", costUsd: 0.02, tokens: [3_000, 100] }),
    ],
    byIon: true,
    need: {
      summary: "Let the docs link checker hook write outside the chat's folder?",
      choices: ["Once", "Always", "No"],
    },
  },
  {
    ...{
      projectId: "docs",
      title: "Translate the glossary into Spanish",
      ask: "Translate the glossary into Spanish.",
    },
    runs: [
      run({
        ...{
          daysAgo: 0,
          hour: 7,
          status: "failed",
          harness: "grok-build",
          costUsd: 0.12,
          tokens: [9_000, 900],
        },
        error: "Grok Build usage limit reached",
      }),
    ],
    need: {
      summary: "Grok Build hit its limit. Continue the Spanish glossary on opencode, or wait?",
      choices: ["Continue on opencode", "Wait"],
      limit: { from: "grok-build", to: "opencode" },
    },
  },
  {
    ...{
      projectId: "payments-api",
      title: "Add store credit refunds",
      ask: "Let refunds go to store credit.",
    },
    runs: [
      run({ daysAgo: 0, hour: 8, status: "done", harness: "opencode", costUsd: 0.09, tokens: [8_000, 400] }),
    ],
    byIon: true,
    need: {
      summary: "Should store credit refunds expire after a year?",
      choices: ["Yes, after a year", "No, never"],
      via: "payments-api's ion: first time this comes up",
    },
  },
];
