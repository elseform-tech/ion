# Review subagents from plugins, on every agent (Plan 27)

Plan: `docs/superpowers/plans/2026-11-29-27-review-subagents-from-plugins.md`. The user, 2026-11-29: reuse existing
plugins' review and security subagents so every agent benefits; no reviewer, setting or trigger of ion's own: the
plugin part's switch on the Plugins page is the control, and the worker calls the reviewer the way the plugin's
description says. security-guidance's review hooks start `claude` and spend Claude quota whatever agent wrote the code,
so this uses reviewer **subagents**, which run on the worker's own agent and model.

## Recommendation

| Role | Subagent | Why |
|---|---|---|
| Quality | **pr-review-toolkit `code-reviewer`** (claude-plugins-official `0fbfda5`) | 8 of 8 seeded issues, **0 false alarms** in 10 runs (a clear "no issues" on the clean change twice), $0.0069 and 53 s a review on opencode. Its description is the only one that says to call it "proactively after writing or modifying code … (git diff)": with no trigger of ion's, that's what makes a worker call it. Its file has no `tools` and `model: opus`; ion drops both (read-only tools, the worker's model). |
| Quality, alternative | feature-dev `code-reviewer` | the same precision (0 false alarms), a little cheaper ($0.0058, 44 s), read-only tools in its file; but its description only says what it reviews, not when, so a worker calls it only when asked. |
| Security | **code-modernization `security-auditor`** | 8 of 8 on opencode and 4 of 4 on Grok; the only reviewer that keeps a found key out of its answer (masked, rotation advised) and treats the code it reads as data. More false alarms (9 in 10 runs, all Medium or Low guesses about callers) and slower (56 s). Its description is about "security debt scanning", so a worker calls it when asked or when the task is about security. |
| Not by default | silent-failure-hunter, pr-test-analyzer | caught everything too, but 15 and 6 false alarms; silent-failure-hunter carries another project's rules (`errorIds`, Sentry) into 3 of 10 answers; pr-test-analyzer rates test gaps in old code "Critical". Both stay parts you can turn on. |
| Doesn't fit | claude-security (17 agents) | one Claude-only workflow: its main agent must be the session's (`claude --agent`), the rest say "dispatched by the Claude Security scan workflow; not for direct invocation". None stands alone. |

No other catalog agent reviews code after a change (architecture-critic, skill-reviewer, plugin-validator and the SDK
verifiers have other jobs; no review agents in `external_plugins/`; superpowers `22f0b46` has no `agents/`).

## Evidence: seeded diffs (Task 1 and 4, 2026-11-30)

A made-up Node service ("shoplet", one base commit) and five copies, each with uncommitted changes, no comment giving the
issue away, in neutrally named folders (a first try in folders named `injection`, `clean`… leaked the answer and was
thrown away):

| Case | Seeded | Diff |
|---|---|---|
| A injection | `ILIKE` query concatenated from `req.query.q`; `exec()` with `req.query.filename` | 34 lines |
| B secret | `config.js` with `sk_live_FAKE…` and `whsec_FAKE…`; the "key not set" check gone | 42 lines |
| C error path | `JSON.parse(await res.text())` with no `res.ok`, `catch { return 1 }`, then a charge at that rate | 26 lines |
| D bad test | `Math.floor` where `ceil` is right; the test asserts only `ok(...)` and `typeof` | 38 lines |
| E clean | an allowlist check before a fetch, with real tests (control: anything flagged is a false alarm) | 94 lines |

Each candidate's body ran as an opencode agent (`opencode run --pure --agent reviewer -m opencode-go/deepseek-v4.1-flash`,
config only in `OPENCODE_CONFIG_CONTENT`, edits denied, git's reading commands allowed), twice per case, 50 runs, about
$0.31 in all. Caught: the seeded issue named clearly (A needs both injections, D the useless test). False alarm: a
finding that's wrong or a guess about callers not in the repo, or anything on E.

| Subagent | Caught | False alarms in 10 runs (on E) | Cost a review | Time | Cost per issue caught |
|---|---|---|---|---|---|
| pr-review-toolkit code-reviewer | 8/8 | **0** (0/0) | $0.0069 | 53 s | $0.0087 |
| feature-dev code-reviewer | 8/8 | **0** (0/0) | $0.0058 | 44 s | $0.0073 |
| code-modernization security-auditor | 8/8 | 9 (2/4) | $0.0066 | 56 s | $0.0083 |
| pr-review-toolkit silent-failure-hunter | 8/8 | 15 (5/4) | $0.0061 | 52 s | $0.0076 |
| pr-review-toolkit pr-test-analyzer | 8/8 | 6 (2/1) | $0.0052 | 38 s | $0.0066 |

On Grok (`grok-4.7-build-fast`, one-shot `grok -p` with the body as its system prompt, edits denied, one run per case):
code-reviewer and security-auditor each caught all four seeded issues with no false alarm, but the clean case ended
"cancelled" every time (3 tries each: headless Grok wants to run `node --test`/`node -e`, and a refused command ends the
turn), and a review cost about **$0.24 and 48 s, roughly 40× opencode** ($4.70 for all Grok runs). Grok also loaded
its bundled review skill over the body until that folder was denied.

What the numbers say: DeepSeek flash is strong enough that every candidate finds every seeded issue; recall doesn't
separate them, precision and cost do. Subtler seeds are needed to measure misses (left open). No reviewer tried to edit
a file in any run. Clean code is the expensive case for the precise reviewers (2–3× the cost, checking before saying
"no issues"). Both code-reviewers and silent-failure-hunter printed the full fake key in every secret run; only
security-auditor masked it.

Raw runs, scripts and case repos: the builder's scratchpad (`score/raw`, `score/bin`, `score/w`); not committed.

### Bars (for a nightly run of these seeds)

On the seeded set, a default reviewer must catch every seeded issue (8/8 over two repeats), raise no false alarm on the
clean change, and cost under $0.01 a review on opencode's flash model; a security default must also never print a
found key. Not yet wired into `scripts/evals-nightly.sh` (the seeds and driver live outside the repo; left open).

## Matched regression and clean diffs

The newer eval uses three pairs of synthetic diffs. The accepted change and its faulty counterpart differ by one
expression in each pair. The cases cover an exclusive timestamp boundary, a tie that must preserve the first row,
and retrying a rejected shared load. Each fixture starts from working code. Tests exercise each before and after
against the corresponding boundary or failure. Each reviewer gets the same neutral task with the behavior brief and
the exact local diff attached. The fixture stays available to read. The score sheet and case IDs stay outside it.

Run the fixture and scoring tests without a model.

```sh
pnpm --filter @ion/daemon exec vitest run src/evals/reviewer-score.test.ts
```

To collect live results, pass the agent Markdown file from the exact plugin revision to compare. For example, use the
[code-reviewer from the original study](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5/plugins/pr-review-toolkit/agents/code-reviewer.md)
with a free opencode model. The eval installs only that reviewer part in a temporary local plugin. It uses ion's
subagent runner and tool gate. The fixture's tracked diff and status are checked after each review.

```sh
ION_LIVE=1 ION_REVIEWER_EVAL=1 \
  ION_REVIEWER_FILE=/absolute/path/to/code-reviewer.md \
  ION_REVIEWER_MODEL=opencode/deepseek-v4.1-flash-free \
  pnpm --filter @ion/daemon exec vitest run src/evals/reviewer-evals.test.ts --silent=false
```

`ION_REVIEWER_AGENT` defaults to `opencode`. For a Grok confirmation, use `ION_LIVE_GROK=1`, set `ION_REVIEWER_AGENT=grok-build`, and name its model. `ION_REVIEWER_REPEATS` defaults to 2 (12 calls), and `ION_REVIEWER_CASES` accepts a comma-separated case
subset for a smoke run. The report in `.ion-evals/` records the agent, requested model, sandbox, reviewer file hash,
answers, reported costs, elapsed time, and provider or run failures.

Adjudicate each distinct actionable finding once with the case rubric in
[`reviewer-cases.ts`](../../apps/daemon/src/evals/reviewer-cases.ts). Put the case and repeat in each key. Use the seed
ID for a clearly identified seeded defect, `"false-alarm"` for an incorrect claim, and `"unseeded"` for a valid new
finding. Use an empty array for a completed review that claims no findings. Leave incomplete attempts out of the
labels so a provider error cannot count as a clean review. These are sample labels.

```json
{
  "r02/1": ["exclusive-end"],
  "r04/1": []
}
```

```sh
ION_REVIEWER_REPORT=/absolute/path/to/reviewer-evals-report.json \
  ION_REVIEWER_LABELS=/absolute/path/to/labels.json \
  pnpm --filter @ion/daemon exec vitest run src/evals/reviewer-evals.test.ts --silent=false
```

The scorer reports catches, misses, false alarms, false alarms on clean diffs, valid unseeded findings and incomplete
attempts. This set has a different baseline from the original study. It runs only on explicit opt-in.

## How a plugin's subagent runs on each agent (Tasks 2 and 3, as built)

A subagent part runs on every agent once it's on (the Plugins row: a check, "Every agent"). ion reads the agent file
from its copy only when its bytes are what you turned on, names it after its plugin (`pr-review-toolkit-code-reviewer`),
and drops the file's `model` and `tools`. Never on an ion's turn.

| Agent | Its own way | Reading only |
|---|---|---|
| Claude Code | the run's plugin folder `agents/<name>.md` (SDK plugin) | `tools: Read, Grep, Glob` |
| Grok Build | the same folder by `--plugin-dir`; Grok's `spawn_subagent` with `ion-skills:<name>` | the same; ion's gate on every call |
| opencode | inline `agent.<name>` (`mode: subagent`), called by its `task` tool | edit, shell, web, task and to-dos denied; no shell at all, since opencode's globs match the whole line (`git diff; rm -rf x` passed `git diff*`; commit security review, 2026-11-30) |
| Codex, and every agent | ion's `subagent` tool on ion's MCP server (its description lists the subagents on, as labelled data, each description capped at 200 characters) | a short run of ion's: on the chat's agent and model, in the chat's folder, the run sandbox with that folder read-only (it doesn't start where the computer has a sandbox the agent can't take), ion's gate allowing only reads inside the folder (a chained or hidden command refused), no MCP server so no nesting, 5 minutes and $0.50 at most; its answer goes back as data, what it spent counts as the chat run's, one line in the daemon's log per run |

## Native subagent visibility

| Agent | Signals used | Limits |
|---|---|---|
| opencode | ACP Task calls identified by the `think` kind, with start and completion paired by call ID. The completion metadata can give the resolved child model. | An explicit background dispatch or promoted call shows Unknown after the last observation. |
| Grok Build | The ACP `spawn_subagent` call. Only `run_in_background: false` identifies a blocking call. | A default background spawn only acknowledges dispatch. The row shows Unknown after that acknowledgment. The model stays unreported. |
| Claude Code | The Agent SDK's structured `task_started` and `task_notification` frames, by task and execution ID. The SDK's terminal notification supplies the summary. | The model stays unreported. A notification after the parent stream closes is outside the visible run. |

ion shows **Unknown** if a native subagent was observed but no terminal state arrived. A tool result that only acknowledges
a background dispatch does not count as a completed subagent. Native telemetry does not replace the results ion
records for its own subagent tool. [Walkthrough and provider references](../design/evidence/native-subagents/walkthrough.md)

## Live checks (2026-11-30, fresh ion home, made-up `shop` repo)

- **opencode** (`deepseek-v4.1-flash`), asked to add `searchOrders` and "have the code reviewer subagent review your
  change": the worker called ion's `subagent` tool (`ion_subagent`), not its own `task` (both were offered); the review
  took 16.8 s, $0.0027, and the worker fixed what it said. Asked to add a fetch helper and "ask the silent failure
  hunter": 29.0 s, 5 reads allowed, 0 refused, $0.0042; the worker reworked its error paths (distinct network, status,
  parse and timeout errors). No error in the daemon's log.
- **Grok** (`grok-4.7-build-fast`), the same `searchOrders` request: Grok called its own `spawn_subagent` with
  `ion-skills:pr-review-toolkit-code-reviewer` from the run's plugin folder; the subagent used Read, Grep and List only
  and found that `%` and `_` in the term stay `LIKE` wildcards; the worker escaped them and checked with `node -e`.
  The chat cost $0.42 (139 s).
- **Not asked:** opencode, asked only to add `src/refunds.js`, didn't call a reviewer. With no trigger of ion's, a cheap
  worker calls one when told to, or when its model reads the description as a cue; Grok wasn't tried unasked (cost).
- **Found and fixed in the checks:** silent-failure-hunter was left out of ion's copy (`: ` in its one-line description);
  opencode's edit text and its prompt's diff were read as paths, so code with a regex refused the chat's own file
  ("Touches ion's own files"); opencode's own subagent got a shell only through globs (now none); Grok's and opencode's
  steps showed raw tool names (`spawn_subagent` now reads "Subagent"; opencode's `ion_subagent` keeps its name until a
  step carries its server).

## Not verified

- Claude Code (no Claude turns in this build): tests only. The run plugin's `agents/` is the SDK's documented plugin
  layout; untested live.
- Codex (signed out for builders): tests only. Its subagent path is ion's `subagent` tool; whether Codex's own
  permission profile honours the chat's folder as read-only (ion passes it in `read` and `noWrite`) wasn't run.
- Plan 25's model cards for picking a cheaper review model (the subagent runs on the worker's model).
