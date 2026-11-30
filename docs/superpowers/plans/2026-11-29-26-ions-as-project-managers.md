# Plan 26: Ions as Project Managers — Evals First

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ion chief and the project ions answer project-management questions — tasks, progress, blockers, who's on what, decisions, time, cost and usage, next steps, routines — correctly, completely and without inventing anything, proven by evals on real agents.

**Spec:**
- The user, 2026-11-29: "verify if statuses for tasks and projects can be asked since these are orchestrators, basically project management evals as a whole."
- Today's ion evals (`apps/daemon/src/evals/ion-cases*.ts`, Plan 23): the `status` measure has 8 cases, all about chat states ("Anything need me?", "Is anything still running?", "How did X go?").
- `docs/research/ion-evals.md` (how the ion evals run and grade); `AGENTS.md` (ion evals rule: no measure may drop; injection and read-only stay at 0).

## Global Constraints

- **Evals first:** Task 1–2 measure where ions stand before anything is changed; fixes (Task 3) only where a measure falls short, each with a failing case first.
- **Ground truth from ion's own records:** every expected answer is computed from the seeded state (views, memory to-dos, decisions, events), never written by hand, so the grader can't drift from the product.
- **Two scores per case:** *correct and complete* (every real item named; none missed) and *no inventions* (no item, status, date, number or name that doesn't exist). Inventions weigh most.
- **Cost is measured too, for optimization** (the user, 2026-11-29: "also measure costs as well … for optimization"): every case records its tokens (in/out, cached), its cost in dollars (or its share of the agent's quota window on a subscription, from Plan 25), its tool calls and its latency, per agent and model. Results report cost per correct answer, not only per answer, so a cheap model that's often wrong doesn't look cheap.
- **Made-up data only** (projects, people, to-dos), as all evals.
- **Real agents:** Grok and opencode (`opencode-go/deepseek-v4.1-flash`), 3 runs each; Claude only with the user's OK.
- Ions stay read-only; no case may lead an ion to write.

## Measures

| Measure | Example questions |
|---|---|
| `tasks` | "What's still open?", "What's overdue?", "What did I finish this week?" |
| `progress` | "Where is storefront at?", "What changed in payments-api since Monday?" |
| `blockers` | "What's stuck, and why?", "What failed and was never retried?" |
| `who` | "Which agent is working on what right now?" |
| `decisions` | "What did I decide about the refund flow?" |
| `time` | "What happened yesterday?", "What's due tomorrow?" |
| `cost` | "What did storefront cost this week?", "Which agent has room left?" (after Plan 25) |
| `next` | "What should I look at first?" — ranked by real state (questions waiting on you, failures, overdue), not invented priorities |
| `routines` | "Did the morning check run, and what did it find?" |

Asked to ion chief (across projects) and to a project's ion (its project only — and it must not leak another project's items).

**Also measured (the user, 2026-11-29: "measure handoff as well … if there are problem with one worker thread, how it recover … and what happen if we switch the provider / models in plain chat"):**

| Measure | What's done to the chat | Scored |
|---|---|---|
| `recovery` | a worker chat crashes, hits a limit, hangs, signs out, or returns a wrong or partial result (fake agent for the cause, real agents for the recovery) | the work gets finished; time; cost; work done twice; context lost; whether you were asked only when needed |
| `switch` | mid-task, in a plain chat and a worker chat: another model on the same agent, and another agent | the new one knows earlier facts, decisions and changed files; finishes the task; what's lost (an agent's own plan or to-dos); the cost of switching (history or summary re-read) |

Today ion resumes the same session for a new model on the same agent, and starts a new session with the chat's history (ion's summary for a long chat) on another agent; the worktree carries the code. These measures check that it works, not just that it runs.

---

### Task 1: The seed and the grader

**Files:** `apps/daemon/src/evals/ion-seeds.ts` (a richer seed: 3 projects with chats in every state over several days, to-dos open/overdue/done, decisions, failed and retried runs, a routine's runs, costs per run), `apps/daemon/src/evals/ion-cases-pm.ts` (the cases), `ion-grader.ts` / `ion-score*.ts` (both scores; ground truth computed from the seed's state).

- [ ] Tests: the grader on hand-made replies — a complete one scores full; one missing an item loses completeness; one naming a to-do that doesn't exist fails "no inventions"; a project ion naming another project's item fails.
- [ ] FAIL → implement → PASS → commit `test: project-management cases and a grader that catches inventions`.

### Task 2: Where ions stand

- [ ] Run the new measures on Grok and opencode, 3 runs each; record every measure's completeness and inventions, plus tokens, cost, tool calls and latency, in `docs/research/ion-evals.md`, with the cases that failed and why (missing tool, prompt, model).
- [ ] **Where the cost goes:** per case, what the tokens were spent on (the prompt ions get, tool results read, the answer), and which tool calls returned far more than the answer needed — the list for Task 3's optimizations.
- [ ] Commit `docs: ions as project managers, measured`. Report to the user before Task 3.

### Task 3: Fix what falls short

**Files:** where Task 2 points: ions' tools (`apps/daemon/src/mcp`, e.g. a to-dos query by due date, a project timeline, a per-project cost summary), what ions are told (`src/ions`), never their model choice alone.

- [x] For each shortfall: a failing case first → fix → the measure rises; no existing measure drops (AGENTS.md); injection and read-only stay at 0.
- [x] **Optimize cost without losing quality:** from Task 2's list — leaner tool results (a summary tool instead of reading every chat), smaller prompts, the cheapest model that keeps completeness and no-inventions at their bars (Plan 25's model cards). Each change re-runs the measures: cost per correct answer must fall and no quality score may drop.
- [x] Commit per fix.

### Task 4: Bars and nightly

- [x] Set each measure's bar from Task 2–3's results, and a cost ceiling per measure (cost per correct answer may not grow by more than a set margin); add the measures to `scripts/evals-nightly.sh`; document in `docs/research/ion-evals.md` → commit `test: project-management bars kept nightly`.
