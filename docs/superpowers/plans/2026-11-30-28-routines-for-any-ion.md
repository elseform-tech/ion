# Plan 28: Routines for Any Ion

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One idea, routines, for every ion. Ion chief or a project's ion owns a routine; it runs once, on a repeat, or when something happens; it reminds you, does work through a worker chat, or reports. You create, move and stop them in plain words to any ion; ion chief lists them all. A reminder is just a routine that reminds you.

**Spec:**
- The user, 2026-11-30: "why make it so complicated, when routines can apply to any ions chief or projects?"; "if the user say 'can you remind me every x day or when'".
- Today: routines are per project (`@ion/config` `RoutineEntry`, `apps/daemon/src/scheduler/routines.ts`), run as a worker chat the project's ion starts; ions can only suggest one (Plan 11 cards); ion chief has none; reminders are only a due-date to-do's one nudge at 9:00 (`src/scheduler/reminders.ts`); "when X" exists only as your own hooks on ion's events.
- Plan 26's `reminders`, `inbox` and `proactive` measures (`apps/daemon/src/evals`) are the bar.

## Global Constraints

- **One model:** `Routine = { owner: "chief" | projectId, when: once | every | cron | on(event), does: remind | work | report, text }`. Today's project routines are routines owned by their project's ion — nothing about them changes for you; the due-date nudge becomes a built-in `remind` routine.
- **Plain words, no needless questions:** a clear request is created directly with a one-line confirmation and Undo ("Every 3 days at 9:00: check the invoices. Undo"); only an unclear one gets a question (Plan 26 `fewer asks`). Routines are ion's own state, not project writes, so ions may create them (they stay read-only for projects).
- **Time is exact:** your time zone, quiet hours respected (a reminder due in quiet hours comes when they end), "every N days" anchored to when you said it, no double runs after a restart (today's `routine.ran` rule).
- **"When X" only on events ion really has** (a chat failed, a question waiting longer than N, a limit reset, a routine ran, a chat finished); anything else is said plainly ("I can't see storefront's CI; I can remind you when its chat fails").
- **One place:** ion chief lists every routine (whose, when, what, next run, last result); Settings shows only a line (quiet UI). `ion routines` lists and edits the same.
- **Cost:** a `work` routine picks its agent and model by Plan 25's cards (cheapest strong enough with room) and says why in its chat.
- **Usual rules:** tests first, opencode first then one Grok confirming run for evals, lab first, tour, made-up data.

## Review Focus

1. A routine can't be made to run too often by accident (a floor, e.g. not more than every 15 minutes, unless you insist) or to start unbounded work (`work` routines go through the same cap and gate as chats ions start).
2. Event-triggered routines can't loop (a routine's own run never triggers itself).
3. Undo really undoes; stopping stops future runs and says so.

---

### Task 1: One routine model

**Files:** `packages/config` (routine entries with `owner`, `when`, `does`), `apps/daemon/src/scheduler` (once / every / cron / on-event; quiet hours; restart-safe), migration of today's project routines and the due-date nudge, `packages/schema` (events, commands).

- [ ] Tests: each `when` kind fires right (fake clock, time zones, quiet hours, restart); old routines run unchanged; the nudge still comes at 9:00.
- [ ] FAIL → implement → PASS → commit `feat: routines for any ion, once, repeating or on an event`.

### Task 2: Ions create and change them from plain words

**Files:** ion's MCP tools for ions (`routine_add`, `routine_change`, `routine_stop`, `routine_list`), what ions are told, the one-line confirmation with Undo in the ion's thread.

- [ ] Tests: Plan 26's `reminders` cases — "every 3 days", "Mondays at 9", "in 2 hours", "when the storefront chat fails", "move it to Tuesday", "stop the Monday one"; no duplicates; unclear → one question.
- [ ] Evals on opencode then Grok once: `reminders`, `inbox`, `proactive` rise; no measure drops.
- [ ] FAIL → implement → PASS → commit `feat: tell any ion "remind me…" and it's set`.

### Task 3: One list, and what a routine does when it runs

**Files:** ion chief's view (all routines), a project ion's view (its own), `ion routines`, the lab first; `remind` posts one line in ion chief's thread plus a notification; `report` posts its summary in its owner's thread; `work` starts a chat as today, with its agent picked by Plan 25.

- [ ] Tests: the list's rows; each `does` kind's result where it should be.
- [ ] FAIL → implement → PASS → tour at 1440×900 and 900×700 → commit `feat: every routine in one place`.

### Task 4: Verify end to end

- [ ] Live on opencode: set, move and stop reminders and routines in plain words with ion chief and a project's ion; an event-triggered one fires on a real failed chat; a `work` routine runs and says why it picked its agent. Evals before/after; docs; walkthrough; PR.
