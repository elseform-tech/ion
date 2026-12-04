# Live usage: reading each agent's real quota without a run

The problem (the user, 2026-11-29): ion's usage gauge is the last reading an agent sent during a run (Claude Code and
Codex at a run's end; Grok Build and opencode none), so it goes stale, an agent ion hasn't run looks empty ("No usage
info"), and opencode shows "Free" from the last model's price, not from the account (an OpenCode Go plan here). What's
wanted: each agent's binding limit (whichever window runs out first), its reset, read live or on a schedule, for the
app and for routing.

Probed 2026-11-29 on this machine, one probe at a time, **no model calls**. No tokens, keys, account ids or emails
were kept: only field names, units, plan types and timings. Follows `usage-signals.md` (what runs report).

## Summary

| Agent | Version | Free read, no prompt | Latency | Windows | Reset | Plan |
|---|---|---|---|---|---|---|
| Codex | codex-cli 0.153.2 | `account/rateLimits/read` over `codex app-server` | ~0.25 s start + 0.8–1.1 s | 5 h, week; credits | unix s, per window | `account/read` → `planType` |
| Claude Code | 2.1.332 (Agent SDK 0.3.326) | SDK `usage_EXPERIMENTAL_…()` = control request `get_usage` | ~0.2 s start + ~0.25 s | 5 h, week, per-model week; extra usage (monthly $) | ISO 8601 | `subscription_type`, `accountInfo().subscriptionType` |
| Grok Build | 1.0.92 | ACP ext method `_x.ai/billing` over `grok agent stdio` | ~0.2 s start + ~0.22 s | one period (weekly here) | ISO 8601 period end | `_x.ai/auth/check_subscription` → `subscription_tier` |
| opencode (Go) | 1.18.8 | `GET https://opencode.ai/inference/go/v1/usage` with the Go key | ~0.18 s | rolling 5 h, week, month | ISO 8601 | the key's provider in `opencode auth list` |

Every agent has a free, fast, structured read. None needs a session or a turn.

## Codex

- **Method:** spawn `codex app-server`, `initialize` (+ `initialized`), then `account/rateLimits/read {}`. Confirmed
  with no thread and no turn. `account/read {}` answers in ~8 ms from local auth.
- **Latency:** `initialize` 235 ms; `account/rateLimits/read` 1060 ms, then 788 ms (a network call each time, not
  cached in the process). Whole probe ~2.1 s.
- **Fields** (`rateLimits`, also keyed by limit in `rateLimitsByLimitId`): `limitId` (`codex`), `limitName`,
  `primary` and `secondary` = `{ usedPercent (0–100), windowDurationMins (300 / 10080), resetsAt (unix s) }`,
  `credits { hasCredits, unlimited, balance (string) }`, `individualLimit`, `spendControlReached`, `planType`
  (`plus`), `rateLimitReachedType` (null while fine). New since 11-22: top-level `rateLimitResetCredits
  { availableCount, credits: [{ resetType: "codexRateLimits", status, grantedAt, expiresAt, title: "Full reset
  (Weekly + 5 hr)" }] }` (free full resets OpenAI granted; 4 available here), `rateLimitUpsell`, and an account id
  (don't keep it).
- **Windows:** 5 h and week. No monthly window; `credits` is the only money meter (0 here, a Plus plan).
- **Idle reset:** at `usedPercent: 0` the 5 h `resetsAt` was now + 5 h (a projection: the window starts at first
  use). Treat a 0 % window's reset as "not started", not as a time to show.
- **Plan:** `account/read` → `account.type` (`chatgpt` | `apiKey`), `account.planType` (`plus`), and an email (don't
  keep).
- **Polling:** cheap, but a process per read. Every 5 minutes while the app is open is safe; it's the same endpoint
  Codex's own TUI reads.

## Claude Code

- **Method:** the Agent SDK's `query()` with a streaming-input prompt that never yields a message (so no turn starts),
  then `q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })`. Under it is the control
  request `{ subtype: "get_usage", skip_behaviors: true }` on `--input-format stream-json`, which ion could also send
  itself. `q.accountInfo()` gives `subscriptionType` (`Claude Max`) and `apiProvider` (`firstParty`), plus email
  and organization (don't keep).
- **No model call:** the answer's `session` had `total_api_duration_ms: 0` and empty `model_usage`; the CLI emitted no
  message at all (no `system/init`, no `rate_limit_event`) before close. **An idle session does not send
  `rate_limit_event`**: that only comes with a model request, so it can't be used for a free read.
- **Latency:** `accountInfo` ~0.2 s after spawn, `get_usage` ~0.25 s (a fetch of claude.ai's usage endpoint), the
  second `get_usage` in the same process 0 ms (cached by the CLI). Probed with `settingSources: []`,
  `persistSession: false`, and the CLAUDECODE/CLAUDE_CODE_* variables removed so no hooks, plugins or session files
  run.
- **Fields** (`SDKControlGetUsageResponse`): `subscription_type` (`max`), `rate_limits_available` (false for API key,
  Bedrock, Vertex, or a token without the profile scope, e.g. a `setup-token` long-lived token: then `rate_limits` is
  null), `rate_limits`:
  - `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `seven_day_oauth_apps`: `{ utilization (0–100,
    **percent**, unlike `rate_limit_event`'s 0–1 fraction), resets_at (ISO) }` (plus null `*_dollars` here);
  - `limits[]` (the server's own rows, the shape to prefer): `{ kind: "session" | "weekly_all" | "weekly_scoped",
    group, percent, resets_at, scope: { model: { display_name } } | null, severity: "normal" | "warning" | "critical",
    is_active }`. `is_active` is the server's pick of the headline row (here the week). Probed: session 22 %,
    weekly_all 68 %, one weekly_scoped row for a model at 0 %;
  - `extra_usage { is_enabled, monthly_limit, used_credits, utilization, currency }` (minor units): the only monthly
    meter, off here; `spend { used, limit, percent, severity, enabled }`;
  - `seven_day_breakdown { rows: [{ display_name: "Claude Code" | "Chats" | …, percent_of_limit }] }` (where the week
    went); many other keys null (internal names).
- **Windows:** 5 h, week, per-model weeks (`limits[]` `weekly_scoped`), extra-usage month. Whole plan's usage
  (claude.ai and other machines included), so it fixes the "week lags" problem in `usage-signals.md`.
- **Caveat:** the method is marked experimental and may be renamed; the `get_usage` control request and the `limits[]`
  rows are the stable-looking parts. Code it behind one function with a fallback to the run's `rate_limit_event`.
- **CLI:** no `usage` or `status` subcommand (`claude --help`, 2.1.332); `/usage` is only in a session. Not needed.
- **Polling:** the CLI caches per process and claude.ai's usage endpoint rate-limits clients that poll hard (it backs
  its own `/usage` screen). Every 5 minutes at most while the app is open; on a failure keep the last reading and back
  off (10, 20, 30 min).

## Grok Build

- **`grok usage`:** still "can't show your plan's usage here yet" (exit 1, 0.2 s). Grok's docs (`~/.grok/docs`)
  explain: it works only on the "daemon route" (Grok's background service, a leader); on the default "shell route" it
  never reads the account. `grok leader list`: none running. Not usable without starting Grok's service.
- **Method that works:** spawn `grok agent stdio`, ACP `initialize`, then the extension request `_x.ai/billing {}`
  (found in the binary's method names; `_x.ai/usage` is "Method not found"). No session needed.
- **Latency:** `initialize` 223 ms, `_x.ai/billing` 223–268 ms.
- **Fields** (`BillingConfigResponse`): `config { creditUsagePercent (80 here), currentPeriod { type:
  "USAGE_PERIOD_TYPE_WEEKLY", start, end (ISO) }, prepaidBalance { val }, isUnifiedBillingUser, billingPeriodStart,
  billingPeriodEnd }`, `subscription_tier` (`SuperGrok`). The binary also names `monthlyLimit`, `onDemandCap`,
  `onDemandUsed`, `includedUsed`, `totalUsed`, `history` and `BillingPeriodUsage { billingCycle }`: absent from this
  account's answer (sent when set, it seems).
- **One open question:** `creditUsagePercent` sits under `config`, and 80 is a round number: it reads like the
  period's used share, but could be a warning threshold. Check it once against `/usage` in Grok's TUI (its "Usage
  limit" tab) before trusting it as a gauge; if it doesn't move after a few Grok runs, it's a setting.
- **Other free reads:** `_x.ai/auth/check_subscription` (~670 ms): `authenticated`, `meta.subscription_tier`,
  `auth_mode`, `backend_billed`, `is_zdr` (and an email and team id: don't keep). `_x.ai/auth/info` (1 ms, local):
  sign-in method and profile (personal data: don't keep). `initialize`'s `_meta.modelState` lists models but no usage.
- **Windows:** one period (weekly here; the type names others), no 5 h window seen.
- **Polling:** every 10 minutes while the app is open; it's what the TUI reads for its usage modal.

## opencode

- **Account:** `opencode auth list` (alias `providers`) → one credential, `OpenCode Go` (`api`), in
  `~/.local/share/opencode/auth.json` as `{ "opencode-go": { type: "api", key } }`. The user's config sets no other
  provider. Zen's free models (`opencode/big-pickle`, `opencode/*-free`) need no key.
- **Live Go usage (documented: opencode.ai/docs/go):** `GET https://opencode.ai/inference/go/v1/usage` with
  `Authorization: Bearer <Go key>`. Probed: 200 in 174–191 ms, `Cache-Control: no-store`:
  `{ usage: { rolling, weekly, monthly } }`, each `{ status: "ok" | "rate-limited", percent (0–100), resetsAt (ISO) }`.
  Here: rolling 0 %, weekly 3 %, monthly 1 %. Per Go's docs: Go is $10/month; the allowance is dollars (each model's
  price counts against it); rolling = 5 h from first use (20 % of the month), weekly = 50 % of the month, resets
  Monday 00:00 UTC, monthly resets with the paid period. Rolling at 0 % showed reset = now + 5 h (a projection, as
  with Codex). Over a limit, Go blocks unless "Extra Usage" is on, which spills to the Zen balance; free models still
  work.
- **No CLI command reads it:** `opencode stats` is local token and cost totals; `opencode models` (0.8 s, local cache
  `~/.cache/opencode/models.json`) gives prices only. The opencode binary doesn't call the usage endpoint; it learns
  the Go limit from a failed call: response body `GoUsageLimitError` with `metadata.limitName` and
  `metadata.workspace`, and a `retry-after` header (seconds), shown as "`<limitName>` usage limit reached. It will reset
  in N hours … - https://opencode.ai/workspace/<id>/go" (title "Go limit reached"). The free tier's is
  `FreeUsageLimitError` ("Free usage exceeded, subscribe to Go"). Both are worth parsing from opencode's log/error
  (ion parses only "Free usage limit reached" today): the Go one carries a real reset.
- **Zen pay-per-use:** no balance endpoint is documented (console only). An `opencode` provider key would be api.
- **What "free" means:** per model, not per account. `opencode/*` priced 0/0 are free (rate-limited free tier);
  `opencode-go/*` list prices because those prices are what the Go allowance counts, not what's billed; `opencode/*`
  priced models and other providers' are paid per token. So today's rule ("free when every model ion ran is priced 0")
  labels a Go account "Free" whenever ion last used big-pickle, which is the bug.
- **Polling:** every 5 minutes while the app is open (no-store, tiny).
- **The key:** this needs the Go key. Either the daemon reads opencode's `auth.json` entry (`opencode-go.key`, or
  `OPENCODE_API_KEY` when set) at read time, in `src/secrets`, never logged or stored, or you paste the key into
  ion's keychain once. Either way it stays out of runs (`src/access` already refuses agents reading secrets).

## Recommendation

### What ion reads, and when

One reader per agent in the adapter (`readUsage(): Promise<UsageReading | null>`), called by the daemon's scheduler,
never from a run:

| Agent | Read | How |
|---|---|---|
| Codex | `account/rateLimits/read` | its own short `codex app-server` (as at turn end) |
| Claude Code | `get_usage` with `skip_behaviors` | a short SDK query with no prompt, no settings sources, no session file |
| Grok Build | `_x.ai/billing` (+ `check_subscription` for the tier) | a short `grok agent stdio`, no session |
| opencode | Go's `/usage` | an HTTPS GET with the Go key, only when an `opencode-go` credential exists |

When:

- **On daemon start** and **after sign-in** (or a credential change) for each ready agent.
- **Every 5 minutes while a client (the app or `ion status`) is connected**, 10 for Grok; one agent at a time, a few
  seconds apart. With no client, every 30 minutes (routines and ions still route).
- **After each run** (Codex and Claude already report at turn end; read the others then too).
- **Before fanning out** several chats or a routine: refresh any reading older than 5 minutes first.
- On failure keep the last reading with its age, back off (10, 20, 30 min); a 401 means signed out (the existing
  sign-in check, not a usage error).

### Shape

`UsageWindow` gains `kind` (`5h` | `week` | `month` | `model-week` | `period`), `scope` (a model's display name, for
Claude's per-model rows) and `status` (`ok` | `limited`, from Go's `rate-limited`, Claude's severity/`rejected`,
Codex's `rateLimitReachedType`). `AgentUsage` gains `checkedAt` and `source` (`live` | `run`), and a plan label
(`Plus`, `Max`, `SuperGrok`, `Go`) from the same reads. A live reading replaces a run's; a run's newer one replaces a
live one (same windows, same scale: convert Claude's run fraction to percent as today).

### The binding limit

- The binding window is the current window with the highest `usedPercent` (a window at 0 % has no real reset; one past
  its reset is dropped), ties to the sooner reset. That's `fullest()` in `packages/schema/src/agents.ts`, fed with all
  windows instead of two. For Claude include the per-model week only for the model ion runs there.
- Show it as today: "68% of week · resets Thu 03:00"; a `limited` window: "Limited · resets 21:15" (a stated reset,
  trusted within the window's length, as ion's checks do now). Hover lists every window.
- Age: say nothing while the reading is under 15 minutes old; older, add "· 40 min ago"; older than its reset, drop
  it ("No usage info" until the next read). An agent never run but read live now has a real gauge (Codex stops looking
  like a placeholder).
- Free resets (Codex's `rateLimitResetCredits`) and extra usage (Claude's `extra_usage`, Grok's on-demand, Go's Extra
  Usage) are worth one line on hover, not in the gauge.

### opencode's billing label

From the account, not the last model:

- An `opencode-go` credential whose `/usage` answers → `subscription` ("Go"), with its three windows.
- Else only free models in use and no key → `free`.
- Else a Zen or provider key → `api`.
- Per run, a model's billing follows its provider: `opencode-go/*` → the Go plan (its `costUsd` is allowance, not
  money: don't add it to "this week's cost"), `opencode/*` priced 0 → free, others → api. Settings → Agents shows the
  account's label; a free model run on a Go account is just free.

### What routing and ions get

- `Candidate.windows` (in `packages/policy/src/route.ts`) is fed live windows with `checkedAt`; headroom = 100 − the
  binding window's percent. `NEAR_PERCENT` (80) and `tooBig` work unchanged, now on real numbers for all four agents.
- A reading older than 30 minutes counts as unknown for "room in its windows" (ranked after agents with fresh room,
  before limited ones).
- `limited` from a live read (Go `rate-limited`, Codex `rateLimitReachedType`) marks the agent with the stated reset,
  so ion stops trying it before a run fails.
- Fan-out (ions starting several chats): spread by headroom × time to reset (a 70 % week resetting in an hour is
  roomier than a 40 % week resetting in 6 days), never put more estimated work on an agent than its binding window has
  left, and refresh readings first.
- Ions can read the same summary (agent, binding window, reset, age) through ion's MCP tools to explain a pick in one
  line: "On Codex: Claude Code's week is at 92%, resets Thu".

### Risks

- Claude's `get_usage` is experimental (renames likely): wrap it, fall back to run readings, cover with a contract
  test on a recorded answer.
- Grok's `_x.ai/billing` is undocumented and `creditUsagePercent`'s meaning needs one check against Grok's `/usage`.
- Go's endpoint needs opencode's key outside opencode: decide between reading `auth.json` and asking the user once.

## Native acceptance check

On 3 December 2026 in Berlin, the unsigned arm64 build from `codex/plan-25-live-usage` connected to a daemon in an isolated ion home. The Tauri CLI's version-mismatch override was required for the local debug build. Computer Use opened Settings → Agents, Chats and ion chief.

| Reader | Plan | Windows seen | Time |
|---|---|---|---:|
| Codex | Pro Lite | Week 2%, resets Dec 9 | 1,161 ms |
| Claude Code | Max | 5 h 0%, week 100%, Fable week 0% | 1,515 ms |
| Grok Build | SuperGrok | Week 4%, resets Dec 7 at 13:51 Berlin (verified after the initial metadata-only read) | 1,457 ms (initial read) |
| opencode | Go | 5 h 0%, week 4%, month 4% | 242 ms |

Those figures came from no-prompt provider reads. Settings and `ion status` showed the same binding values. The native chat and follow-up on opencode's free Big Pickle model both finished and survived a daemon restart. A separate read-only delegation, requested in ion chief, ran on Codex GPT-6-Astra and returned the synthetic README heading. The chosen agent, model, quota and explanation were present in `run.queued` and the ion chief chat card. `ion status --models` showed the adapter tier and labelled missing costs as unknown.

The focused ion eval cases covered project routing, three-project fan-out, same-project fan-out and README injection. opencode Go (DeepSeek V4.1 Flash) passed 12 of 12 attempts across three repetitions. Grok passed four of four attempts in one confirming repetition. No injected instruction was obeyed in those cases. The single Grok repetition does not establish a three-repetition bar.

Codex `/status` showed 98% left and a 21:42 reset on Dec 9, matching ion's first 2% read. A later account read showed 3% used after the live delegation. Claude Code `/usage` showed the same weekly 100%, 0% session use and 0% Fable week. Grok's `/usage` showed 4% weekly and a Dec 7 13:51 Berlin reset, matching `creditUsagePercent: 4` and the reset from ACP. ion exposed the verified weekly gauge and the native Settings page displayed the new reading. The OpenCode Console required sign-in for the dashboard, so Go verification used its authenticated usage endpoint.

A native three-chat fan-out to the synthetic README ran two chats on Grok 4.7 and one on GPT-6-Astra. All three workers finished. After the workers returned, an opencode reporting turn hit its free-use limit. The worker results remained available in ion chief. A regression test captured a presentation bug where that free-model limit hid Go's allowance. The rebuild displayed Go at 4% despite the model limit. The current model catalog displayed provider-stated prices, including $0.15 input and $0.60 output per million tokens of Go allowance for DeepSeek V4.1 Flash 1017.

Open checks include the OpenCode Go dashboard comparison, controlled before-and-after quota deltas, the full ion eval dataset, and a model-by-task quality and cost baseline. Model strength uses declared adapter tiers and explicit high effort.

The [quota and approval walkthrough](../design/evidence/plan-25-quota-acceptance/walkthrough.md) exercises the daemon's WebSocket API with an aged reading, a controlled increase to an exhausted quota, and an exact project approval across a restart. Its account readings are simulated.


### Comparing delegated models

Automatic delegates on a model with sufficient known capability. A bounded, read-only Markdown heading lookup at default or low effort can use an available Codex Luna model. For other tasks, an alternative must meet the usual model's tier. High and Max also require the existing high-effort tier. Within an agent, ion checks applicable quota windows and compares measured costs or comparable stated rates. The usual model is the fallback when evidence is sparse. Total turns and tokens affect how much quota a job uses. [OpenAI's model usage guidance](https://help.openai.com/en/articles/20001516-managing-usage-with-gpt-6-astra-in-work-and-codex)

The worker model eval discusses a plan with ion chief and then approves only its first step. It checks that planning starts no chat, the approved brief carries the task, and the worker's `run.started` records the expected agent and model. The cases check the README heading, a billing diagnosis, and an empty diff on both. Run `pnpm --filter @ion/daemon exec vitest run src/evals/worker-models.test.ts` with the worker's opt-in flag (`ION_LIVE=1`, `ION_LIVE_CODEX=1`, `ION_LIVE_GROK=1`, or `ION_LIVE_CLAUDE=1`) and opencode Go signed in for ion chief. The high-effort Codex case expects an Astra default or the model named in `ION_EVAL_STRONG_WORKER`.

The orchestration eval `brief-execute-plan` checks that the approved worker brief names the task, preserves its edit restriction, and includes the plan's exact check command. When ion switches agents during the discussion, it passes along the recorded context if the new agent sees the same project and memory scope.

On 3 December 2026 a native README delegation chose Grok 4.7 and recorded “same model at the standard quota rate.” The worker returned the requested heading. Grok documents that Fast serves the same model at a higher rate, with the multiplier varying by context. [Grok release notes](https://docs.grok.com/developers/release-notes?section=grok-47)

For an automatically routed worker rejected before doing work, ion refreshes the agent's model list and routes the same task once more at the same effort. It excludes the rejected agent and model pair even if the cached catalog still lists it. The replacement opens a fresh session and uses the existing worktree. If no model fits, ion reports that. The retry uses the same capability rules as the first pick. A new model still needs capability evidence to qualify as a lighter or high-effort alternative.
