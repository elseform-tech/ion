# Plan 27: Review Subagents from Plugins, on Every Agent

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Install existing review and security plugins once from a catalog, and their subagents work on Claude Code, Codex, Grok Build and opencode. When a worker chat writes code, it calls the plugin's reviewer the way the plugin says to ("use after writing code"), and fixes what it finds. No reviewer of ion's own and no setting of ion's: the plugin's own switch on the Plugins page is the control (the user, 2026-11-29: "we do not need settings … since it is just plugins").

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
- **No setting of ion's, no trigger of ion's:** when a review happens is the plugin's (its subagent's description, or its own hook); ion only makes the subagents reachable on every agent. A review never asks you anything.
- **Usual rules:** tests first, no model calls in tests, lab first, tour, live on opencode and Grok (Claude/Codex with the user's OK).

## Review Focus

1. A subagent can't call a subagent through ion (no nesting), and each run has a time and cost cap.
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

### Task 3: Codex and any agent can call a plugin's subagent

**Files:** ion's MCP server for runs (`apps/daemon/src/mcp`: a `subagent` tool listing the subagents whose parts are on, and running one), the run that does it (same worktree, read-only sandbox, the gate refusing writes, on the worker's agent and model unless the agent file names another), the chat (its result as a step).

- On an agent with no subagents of its own (Codex), the worker calls ion's `subagent` tool with the subagent's name and the task; on the others it's there too but their own way comes first.
- The subagent's result goes back to the worker as the tool's answer; the worker decides what to fix, as with a native subagent.
- [ ] Tests: only subagents whose part is on are listed; the run can't write; a subagent can't call `subagent` again (no nesting); nothing on an ion's turn.
- [ ] FAIL → implement → PASS → live: Codex (with the user's OK) or opencode calling the reviewer → commit `feat: any agent can call a plugin's subagent through ion`.

### Task 4: Measure it

- [ ] On the seeded diffs and on live chats (opencode, Grok): issues caught vs missed, false alarms, rounds, cost and time per review, and cost per real issue caught; compare review models by Plan 25's cards. Results in `docs/research/review-subagents.md`; bars into the nightly evals.
- [ ] Tour (a subagent's step in a chat, the Plugins row) at 1440×900 and 900×700; docs; PR.
