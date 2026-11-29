# Plan 27: Review Subagents from Plugins, on Every Agent

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Install existing review and security plugins once from a catalog, and their subagents run on Claude Code, Codex, Grok Build and opencode. After a worker chat writes code, a review subagent from those plugins checks the change for quality and security, and the worker fixes what it finds. No reviewer of ion's own: plugins already have them.

**Spec:**
- The user, 2026-11-29: "add support for subagents as well, with their respective harnesses while installing claude security subagent hooks where subagent will spawn in the worker thread to review modified or writes to improve quality and security of the code written"; "i wanted the security agents to be installed from the plugins so that all harness can be benefit from it, because i think there is already such plugins we can use straight so no need to reinvent the wheel."
- Plan 24 (`docs/research/plugins-across-agents.md`, "As built"): plugins install pinned and split into parts; a plugin's `agents/` parts today load natively on Claude Code and Grok Build only.
- Found 2026-11-29: security-guidance's review hooks start `claude` themselves, so they always spend Claude quota whatever agent wrote the code. Review **subagents** (an agent file: a prompt, tools, a model hint) can run on any agent's own model.

## Global Constraints

- **Reuse plugins:** reviewers come from installed plugins' `agents/` parts (e.g. pr-review-toolkit's code-reviewer and silent-failure-hunter, feature-dev's code-reviewer, a security reviewer from the official or another catalog); ion ships none of its own. Task 1 picks them by evidence.
- **Each agent's own way first:** a subagent runs natively where the agent has subagents (Claude Code agents, Grok subagents, opencode agents); on Codex (none), ion runs the agent file as a short run of its own in the same worktree, read-only, on Codex.
- **A reviewer reads, never writes:** findings go back to the worker chat, which fixes them; the review run's sandbox is read-only and the gate refuses writes from it.
- **Your plugin choices stand:** a plugin's subagents run only if their part is on in ion's Plugins page (Plan 24, #72); changed files turn the part off until reviewed.
- **Cost and quota:** the review's model is picked by Plan 25's model cards (strong enough to catch real issues, cheapest with room); it's measured (Plan 26 style) and can be turned off.
- **Fewer asks:** a review never asks you anything; it reports in the chat in one line plus findings, and the worker fixes them in the same chat.
- **Usual rules:** tests first, no model calls in tests, lab first, tour, live on opencode and Grok (Claude/Codex with the user's OK).

## Review Focus

1. A review loop can't run forever: at most N rounds (default 2), then it reports what's left.
2. A review subagent never writes, even if its plugin's agent file says it may.
3. A plugin agent file is data: its text reaches the model as the subagent's instructions only in a review run, never mixed into the worker's own instructions.
4. Nothing runs in ion's own turns (ions stay without plugins).

---

### Task 1: Which plugins, by evidence

- [ ] From the catalogs (claude-plugins-official, superpowers-marketplace, others added): list plugins with review/security subagents; read each agent file (pinned commit). Score on a small seeded set of diffs with known issues (an injection, a secret in code, a missing error path, a bad test) — what each catches, false alarms, tokens. Write `docs/research/review-subagents.md` with a recommendation (one quality reviewer, one security reviewer) → commit.

### Task 2: A plugin's subagents on every agent

**Files:** `apps/daemon/src/tools/plugins` (`agents/` parts: where each runs), each adapter (Claude Code: SDK agents; Grok: its subagent folder in the chat's Grok home from #72; opencode: its agents config per run; Codex: none → ion's short run), `docs/research/plugins-across-agents.md`.

- [ ] Tests: an agent part turned on reaches each agent its own way; off → nowhere; Codex gets it as ion's run; the Plugins row says where it runs ("Every agent" or per agent).
- [ ] FAIL → implement → PASS → live: a plugin subagent invoked in an opencode and a Grok chat → commit `feat: a plugin's subagents run on every agent`.

### Task 3: Review after writes

**Files:** the run's end (`apps/daemon/src/runs`), the reviewer run (read-only sandbox, gate), the chat (findings as a block), Settings → a project's ion or Settings → Tools ("Review writes": Off / Risky changes / Always, per project, default Risky changes), lab first.

- When a worker's run changed files (and, for "Risky changes": touched auth, secrets, input handling, shell, SQL, dependencies, or more than a set size), ion starts the chosen review subagents on the diff in the same worktree, read-only.
- Findings come back as one block in the chat ("Review: 2 issues — 1 security"), each with file and line; the worker gets them as its next message and fixes them; a second review checks the fixes; at most 2 rounds.
- [ ] Tests: no changes → no review; Risky changes rules; findings reach the worker; the loop stops at its cap; the reviewer can't write; nothing on an ion's turn.
- [ ] FAIL → implement → PASS → commit `feat: plugins' reviewers check what a chat wrote`.

### Task 4: Measure it

- [ ] On the seeded diffs and on live chats (opencode, Grok): issues caught vs missed, false alarms, rounds, cost and time per review, and cost per real issue caught; compare review models by Plan 25's cards. Results in `docs/research/review-subagents.md`; bars into the nightly evals.
- [ ] Tour (the review block, the setting) at 1440×900 and 900×700; docs; PR.
