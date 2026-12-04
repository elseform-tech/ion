# ion — handoff (2 December 2026)

For the next coding agent picking up ion. Read `AGENTS.md` first (layout, walls, rules, code health), then this file.
`main` is at `a3f5415e` (#82). Nothing is running; no open work branches except the plans below.

## State of main

Merged since Plan 24 (newest first):

| PR | What |
|---|---|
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

### 1. Plan 25 — live usage (not started)

Plan: `docs/superpowers/plans/2026-11-29-25-live-usage.md`; research: `docs/research/live-usage.md` (every agent has a free read of its real quota: Codex `account/rateLimits/read`, Claude SDK usage (experimental), Grok `_x.ai/billing`, OpenCode Go `/usage`).

- Read each agent's quota for free on a schedule; show the binding limit (whichever of 5 h / week / month runs out first) with its reset and the reading's age.
- Verify accuracy against each agent's own display (Claude `/usage`, Codex `/status`, Grok `/usage`, OpenCode Go's page); hide a gauge that doesn't match. Grok's `creditUsagePercent` must be checked before it's shown.
- opencode billing from the account (the user has an OpenCode Go plan; today it shows "Free" from the last model). The Go key is read from opencode's own `auth.json` in `apps/daemon/src/secrets`, never stored elsewhere or logged (decided).
- Model cards (strength, cost, quota, each labelled measured/stated/tier) so ions pick the cheapest model strong enough, with room; the choice and its reason logged on `run.queued` and said in one line.
- **Added after #82:** hand-overs and recovery must pick their model through these cards. Today they use the receiving agent's default (on opencode the free model, which ran out, and no setting changes it).
- Plan 26's `cost` measure then gets real usage numbers.

### 2. Plan 28 — routines for any ion (not started)

Plan: `docs/superpowers/plans/2026-11-30-28-routines-for-any-ion.md`.

One routine model for ion chief and project ions: once / repeat / on a real event; reminds you / does work / reports. A reminder is a routine that reminds you. Ions create, move and stop them from plain words with a one-line confirmation and Undo (routines are ion's own state, not project writes). Ion chief lists them all. Today: routines are per project only, ions can only suggest them, reminders are a due-date to-do's one nudge at 9:00. Plan 26's `reminders` measure is the bar (it passes today only because ions say plainly they can't).

### 3. Smaller items

- A plugin's commands still never reach a run (its subagents do since #76).
- Plan 27's reviewer evals need harder seeded diffs so misses show (all candidates caught all current seeds).
- opencode writes long option descriptions that get ellipsised in the question box; tighten ion's `ask` tool guidance.
- TypeScript 7 / ESLint 10 / `@types/node` majors: a planned upgrade (Dependabot ignores those majors).
- Codex last: it isn't checked live (no Codex turns run in this period).

### 4. Open pull requests

Five Dependabot PRs, not reviewed: #83 (dev-tools group, 2 updates), #84 (ws 8.23.0 → 8.23.1), #85 (lucide-react 1.81.0 → 1.83.0), #86 (@tauri-apps/api 2.12.5 → 2.13.0), #87 (cookie 0.18.2 → 0.18.3 in `apps/desktop/src-tauri`). Check each for majors before merging; GitHub's macOS runners sometimes queue ~15 min and cancel — re-run rather than assume a hang.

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

## Artifacts

- Walkthrough (private, the user's): https://claude.ai/artifact/KXk7wL4pS9FSUMjfzMXXZY — latest is version 24 (missing #80–#82). An exported copy is in `~/Documents/ChatGPT/ion-handoff/walkthrough/`.
- Question box mockup (approved design, now built in #81): https://claude.ai/artifact/PmGSDw19u22yV9E1v1uS2s — copy in `~/Documents/ChatGPT/ion-handoff/question-box.html`.
- The design lab is the source of truth for UI: `docs/design/ion-design-lab.html`.
