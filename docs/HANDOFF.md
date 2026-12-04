# ion cloud handoff

Read [AGENTS.md](../AGENTS.md) first. This branch starts from `main` at `422d405f` (PR #95) and adds the
workspace sketches and backlog. Pick up the first item under [Workspace backlog](#workspace-backlog).

- [Walkthrough index](design/walkthrough.md) points to checked-in screenshots, verification notes, and the scripted tour.
- [Design Lab index](design/README.md) points to the runnable lab and its key screens, including the workspace scenario.
- [Architecture contract](architecture/contract.md) covers the event flow, adapters, and package boundaries.

## State of main

Merged since Plan 24 (newest first):

| PR | What |
|---|---|
| #95 | Packaged desktop app, signed update flow, startup retry, and daemon handoff during updates. |
| #94 | Timed reminders and scheduled project work for ion chief and project ions. |
| #92 | Walkthrough and Design Lab evidence checked in CI. |
| #91 | Clearer ion conversations, delegated-chat previews, and live multi-turn eval requirements. |
| #90 | Retired worker-model recovery and the separate chat workspace. |
| #89 | Live quota windows and model-aware delegation. |
| #82 | After a hand-over, Auto's judge weighs the chat's original request; a limit hand-over waits up to 20 s for an agent whose first readiness check is still running. |
| #81 | Question box redesign (one card for chats and ion chief; numbered options with one-line trade-offs; press a number twice; composer blocked while open); Settings → Tools rows show no commands or paths. |
| #80 | A handed-over Grok chat no longer waits on ion's sandbox (Grok's versioned program name, its housekeeping writes). |
| #79 | Plan 26 Tasks 3–4: ions as project managers fixed (`chat_list` tool, run errors, dates, "look at first", recovery for crash/hang/signed-out/wrong "done", inbox via `show_question` + the user's click); bars kept nightly. |
| #78 | Every retry/restart/reconnect bounded, exponential backoff + jitter (`packages/adapter-kit/src/backoff.ts`); CI `check` job has a 20-minute timeout. |
| #77 | Plan 26 Tasks 1–2: project-management / recovery / switch evals and first results. |
| #76 | Plan 27: review subagents from plugins on every agent (native on Claude Code, Grok, opencode; `subagent` tool on ion's MCP server for Codex and others). |
| #75 | ion's tools win on a shared name, on every agent; one global "Use ion's tools" switch; "Use its own tools" stays per agent. |
| #74 | opencode skips `~/.opencode`; Grok's config is a secret; ion's own tools aren't "ion's files"; `tour.sh stop` stops only its own tour; `copy-lab.mjs` by markers. |
| #72 | Worker chats get only what ion's Plugins page has on (Grok no longer loads Claude Code plugins). |
| #64, #62 | Sandbox asks for exactly what was blocked (macOS denial report); whoever approved the call covers it (Auto: judge; Full: no ask) except ion's own rules. |
| #65 | Quiet Settings (toasts fade, errors by their control, states as icons); first run without a folder step. |
| #63 | Agents' model lists saved and shown at once, refreshed in the background. |
| #61 | Follow-ups keep the chat's model/effort/access; opencode cost counted once. |
| #59, #60 | Plan 22 lighter ion; Plan 24 plugins for every agent. |

Docs that describe what's built: `docs/research/` (`sandbox-denials.md`, `ion-evals.md`, `judge-evals.md`, `plugins-across-agents.md`, `review-subagents.md`, `quiet-settings.md`, `live-usage.md`, `usage-signals.md`).

## Open work, in order

### Workspace backlog

[Workspace scenario at 1440 × 900 and 900 × 700](design/ion-design-lab.html#workspace-scenario).

1. **Subagent visibility.** Add a Subagents icon to the right-hand workspace. List each subagent's name,
   assigned task, agent, model, status, and elapsed time. Open a row to see its findings or failure reason.
   Link the compact chat entry to that row. Start with subagents launched through ion, then cover those launched
   by the harness. Show a model when ion can verify it. Fold the raw `ion_subagent` tool label into this work.
   Verify that two reviewers run in parallel, one finishes and one fails, and both outcomes survive reopening
   the chat. [Design Lab sketch and 8-bit worker study](design/ion-design-lab.html#worker-avatar-study).
2. **Background task status.** Extend the existing Tasks tab to show which worktree processes are running and
   which have exited. Keep the port and Stop controls for running processes. Show exit codes and recent output
   when ion captures them. Verify with a dev server and a one-off test command running side by side.
3. **Workspace terminal.** Start with Open Terminal Here from the workspace. It opens the chat's worktree.
   Add an embedded shell as a follow-up if it is useful to keep it beside the chat. Define what opening,
   closing, and stopping a shell session does before building that follow-up.

### Other open work

- **Plan 25 · Live usage.** Quota reads and model-aware delegation shipped in #89. Model retirement recovery
  followed in #90. Verify stale and exhausted quota behavior, measure controlled quota changes, and check
  that an approved edit keeps its scope through Auto and a daemon restart. See the [acceptance notes](research/live-usage.md#native-acceptance-check).
- **Plan 28 · Routines.** Reminders and scheduled project work shipped in #94. Undo, event triggers, and
  scheduled reports remain. See [Routines](routines.md).
- **Plan 27 · Reviewer evals.** Add subtler seeded cases and clean diffs so the benchmark can measure misses
  as well as false alarms. See [Reviewer evals](research/review-subagents.md).
- **Question choices.** Verify that long trade-offs stay readable in a 900 × 700 window.
- **Plugin commands.** Run a small fixture to check which plugin commands reach worker chats on each harness.
- **Toolchain.** Major TypeScript, ESLint, and Node type upgrades remain separate maintenance work.

## How the user works (standing rules)

- **Merges and outward actions need the user's OK.** Open PRs freely; never merge without being asked. Dismissing CodeQL alerts also needs the user's OK (false positives in tests have been dismissed "used in tests" with a reason).
- **Verify end to end** on real agents, not only tests: opencode first (`opencode-go/deepseek-v4.1-flash`; the free model often runs out), then Grok once to confirm. **No Claude turns unless the user approves** (save Claude quota). Read `daemon.log` and the chat's events after live runs.
- **Evals:** iterate on opencode, one confirming Grok run; report spend. No measure may drop below its bar (`apps/daemon/src/evals/ion-bars.ts`); injection and read-only stay at 0.
- **UI:** lab first (`docs/design/ion-design-lab.html`, `scripts/copy-lab.mjs` → `lab.css`), then the app; tour at 1440×900 and 900×700 per AGENTS.md; made-up data only in screenshots (use the tour's fake agents home — never show the user's real servers, skills or plugins).
- **Quiet UI:** confirmations fade, errors sit by their control and clear on success, states are icons with words on hover; protection-lowering states ("No sandbox") keep a visible word. No commands/paths in Settings → Tools.
- **Fewer asks:** ask only on real security risk or a real project question; never twice for one action. Whoever approved an action covers what it needs (Auto: the judge; Full: allowed) except ion's own rules and folders, which are never offered.
- **Ions never decide for the user:** no ion tool settles an approval/question (ion chief shows the item's card; the user's click answers it); ions can't start a chat to do what's waiting on the user or what the gate refused. Ions are read-only for projects.
- **Retries:** every retry bounded, exponential backoff + jitter (`backoff.ts`).
- **Plain words** in UI and CLI (AGENTS.md word table); no renames of "ion chief" or "Dream".
- **Security reviews** come back on most commits (an automated reviewer); fix valid findings test-first, and say why when one doesn't apply.
- **Machine load:** one heavy job at a time; run full `pnpm check`, live evals and tours only when the 1-minute load is under 10. Kill any daemon/vite/tour you start by pid (`scripts/tour.sh stop` only stops its own tour now).

## Cloud verification

Use the [repo walkthrough](design/walkthrough.md) to choose prior evidence and the tour entry point. Use the
[Design Lab index](design/README.md) to open the sketch and compare it with the app. Keep synthetic fixtures
in walkthrough evidence. Record the platform, dimensions, and whether the agent was live or simulated.
For native macOS or provider checks unavailable in the cloud environment, record the remaining check in the PR.
