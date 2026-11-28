# Lighter ion: what ion's own work costs

Plan 22, Task 1 (2026-11-28). Measured before any cut. Every number says how it was measured. Nothing here was sent
anywhere, and the doc holds totals only.

## What counts as ion's own

ion stamps each of its own model calls with a `purpose` on `usage.reported` (`packages/schema/src/own-use.ts`). These
are every place ion starts a model call on its own behalf:

| Purpose | Where it starts | What it is |
|---|---|---|
| `judge` | `access/runner.ts` (`harnessRunner`, "judge") through `access/judge.ts` | Auto's judge on a chat's tool call, and ion's gate on an ion's call to your servers (`ions/servers.ts`). |
| `ions` | `ions/turn.ts` | A turn of ion chief or a project's ion, including a thread's report turn. |
| `dream` | `ions/turn.ts` (the `_dream` ion), started by `scheduler/dreams.ts` | Dream tidying memory, on ion's brain. |
| `answers` | `access/runner.ts` (`harnessRunner`, "brain") through `decisions/match.ts` and `ions/same.ts` | Answering an agent's question from your past answers, and "same question?" for ions' questions. |
| `checks` | `scheduler/agent-smoke.ts`, and `access/judge-check.ts` on its own runner (`api/own-models.ts`) | The nightly agent checks and the judge checks ("Check as judge", and free agents checked by themselves). |

No purpose, and not ion's own: a run in a chat, including a chat an ion started (`views/usage.ts` files it as
`chats`).

These make no model call at all (code read, 2026-11-28):

- the morning briefing (`notify/briefing.ts`) builds its lines from events;
- handoff briefs (`runs/brief.ts`, `chatBrief`) and a long chat's fresh-session summary build theirs from events and
  the worktree's diff.

So "briefing" and "handoff" spend 0 model tokens and have no purpose.

Usage from before this change has no stamp. The view files a row with no chat and no purpose as `other`.

## Where it shows

One line, the same in both places (`ownUseLine`):

- Settings → Agents, as a quiet last row under Coding agents (the lab has it in the same place).
- `ion status`, after the agents' lines.

```
ion's own use this week: 199k tokens · ions 84% · judge 16%
```

A share under 1% is left out, and the line is hidden when ion used nothing this week. "other" (from before purposes)
counts in the total but is never shown as a share, so an upgraded ion never reads "other 100%".

## Real use (a week)

The user agreed on 2026-11-28 to a read-only look at their real ion home. I couldn't measure a week of it:

- **The real home is empty.** By `packages/config/src/paths.ts` it's `~/.config/ion/config.toml` and
  `~/.local/share/ion/`. There's no config file, and the data folder holds only an `opencode/` folder (no `ion.db`).
- **The only long-running daemon can't be read.** It has run since 2026-11-19 with `ION_HOME=/tmp/ion-tour`, a tour
  home with seeded chats. Its `ion.db` was deleted from disk while still open, and reading it would mean going
  through the daemon, so I didn't.

What follows comes from two other sources instead:

1. **A past live session.** The `livehome` scratch home, 2026-11-23 20:24 → 2026-11-24 00:29, ran real Grok calls
   while Plan 21 was being built. It came before purposes existed, so its classes are inferred from where each event
   sits:
   - no chat and no run: judge, answers or checks;
   - no chat, with an ion turn's run: ions or Dream;
   - a chat: chats.
   I read a copy of its `ion.db`, through SQL on `usage.reported` totals. No message text was read.
2. **This task's live session.** A fresh `ION_HOME` under the scratch folder, 2026-11-28 10:41 → 10:44. Purposes
   were stamped, so these numbers are measured, not inferred.

### Past live session (inferred classes)

| Class | Calls | Tokens | Cost reported | Agent and model |
|---|---:|---:|---:|---|
| Judge, answers or checks (no chat, no turn) | 61 | 990,544 | $3.61 | Grok Build, grok-4.7-build-fast |
| Ion turns | 7 | 271,614 | $0.63 | Grok Build, grok-4.7 |
| Chats | 3 | 90,009 | $0.34 | Grok Build |

ion's own calls were 93% of all tokens in that session (1,262k of 1,352k). The 61 calls in about 3 hours are about one
judge check's case list (the judge evals are 59 cases), so most of them were probably `checks`, not the judge on your
chats. That's inferred: before this change the ledger couldn't tell them apart.

### This task's live session (measured)

The setup was ion's brain on Grok (`grok-4.7`) and the judge on Grok (`grok-4.7-build-fast`). I sent two messages to
ion chief, two to the project's ion, and one chat with Auto access that edited a file and ran it.

| Purpose | Calls | Tokens per call | Seconds per call | How measured |
|---|---:|---|---|---|
| `ions` (Grok) | 2 | 31,495 and 34,386 | 11.0 s (chief), 27.7 s (project) | `usage.reported` with purpose; `ion.heard` → `ion.said` |
| `ions` (Claude Opus 5.5, fallback) | 2 | 61,005 and 40,614 | 9.6 s, 5.0 s | as above (see Concerns) |
| `judge` (Grok fast) | 2 | 15,736 and 15,737 | 6.2 s and 6.2 s | `usage.reported`; `tool.started` → `approval.resolved` |
| chats (not ion's own) | 1 | 33,926 | 40.8 s whole chat | `usage.reported` on the chat's run |

The line after the session read `ion's own use this week: 199k tokens · ions 84% · judge 16%`. The chat's 34k tokens
were rightly left out.

**How much of each call is ion's own text.** Measured as character counts of what ion sends, from the built code.
Tokens are estimated as characters ÷ 4.

| What ion sends | Characters | About this many tokens |
|---|---:|---:|
| The judge's prompt (the chat above, no past decisions) | 1,240 | 310 |
| ion chief's instructions | 3,716 | 930 |
| A project ion's instructions | 3,332 | 830 |

A judge call used 15,736 tokens. Grok reported about 15,600 as input, of which ion's prompt is about 310. So about 98%
of a judge call is Grok's own session context, which a bare session doesn't remove. An ion turn on Grok used
31–34k tokens. ion's own text in it (instructions plus its tool list, below) is about 2–3k.

## ion's tools, per kind of session

Counted with an in-memory MCP client calling `tools/list` against the built daemon (`registerIonTools` and
`registerTools`). The JSON is what an agent receives at the start of a session.

| Session | Tools | `tools/list` characters | Description characters | About this many tokens |
|---|---:|---:|---:|---:|
| A chat's run | 8 | 3,683 | 711 | 920 |
| ion chief's turn | 13 | 6,859 | 1,923 | 1,710 |
| A project ion's turn | 9 | 4,460 | 1,490 | 1,120 |
| A report turn | 9 | 4,460 | 1,490 | 1,120 |
| Dream | 5 | 2,862 | 530 | 720 |
| A nightly check | 1 | 240 | 65 | 60 |

The agents' own built-in tools (Grok's, opencode's, Claude Code's) can't be counted from ion. They're inside the
roughly 15k tokens a bare Grok session costs per call, above. Task 5 (showing agents' own tools) is on hold.

## Readiness checks

These were timed through ion's own code path: `harnessInfos` from `apps/daemon/dist/api/commands.js`, in a fresh
process. They only read: no login, no logout, no model call. All four agents were signed in.

| Agent | Cold (alone, fresh process; 3 runs) | Warm re-read (`refresh`; 3 runs) | Cached answer |
|---|---|---|---|
| opencode | 3.5 s, 4.5 s, 5.3 s | 3.5 s, 4.3 s, 4.0 s | 0–1 ms |
| Grok Build | 1.5 s, 2.1 s, 1.6 s | 1.5 s, 1.8 s, 1.6 s | 0–1 ms |
| Claude Code | 1.7 s, 1.6 s, 1.1 s | 0.7 s, 1.2 s, 1.9 s | 0–1 ms |
| Codex | 0.25 s, 0.48 s, 0.29 s | 0.41 s, 0.60 s, 0.89 s | 0–1 ms |
| All four at once (`list`, cold) | 4.7 s, 7.9 s, 7.0 s | — | 0–1 ms |

"Warm" barely helps: each re-read asks each agent's CLI again.

**How often they run** (code read, `api/commands.ts`, `api/harness-infos.ts`). The daemon reads every agent at start
(`warm`). After that, any caller re-reads every agent whose answer is older than 60 s (`maxAgeMs: 60_000`) in the
background. Callers include:

- `usage.list`, which Settings → Agents calls on every usage event, and `ion status`;
- the judge's and the brain's agent pick (`soon(1000)`);
- the limit question;
- Settings.

So while ion is in use, all four CLIs are asked again up to about once a minute (from the code, `maxAgeMs`; not
observed in a log): roughly 7–9 s of CLI work each time, and
opencode is half of it. A fresh daemon's first `ion status` waits up to 4 s for them (`settled(4000)`).

## Where ion's own tokens and seconds go (biggest first)

1. **Judge and check calls, not told apart, in tokens.** In the past session, 61 calls with no chat and no turn were
   990k tokens ($3.61), 73% of every token spent. That class is *inferred*: before this change the ledger couldn't tell
   the judge from judge checks (or answers), and the 61 calls were probably mostly judge-check cases, not the judge on
   your chats. What is *measured* about the judge itself: about 15.7k tokens per call on Grok fast, of which about
   15.4k is Grok's own session context and about 310 is ion's prompt (`usage.reported` with `purpose: judge`, 2 calls,
   2026-11-28).
2. **An ion turn's agent overhead, in tokens.** A turn on Grok costs 31–34k tokens. ion's own instructions and tools
   are about 2–3k of that, and the rest is Grok's own context. The past session averaged 38.8k per turn over 7 turns.
   *Measured:* `usage.reported` with `purpose: ions` (2 turns), and inferred over 7 turns.
3. **The judge's wait, in seconds.** 6.2 s per judged tool call (2 of 2), on the chat's own path: 12.4 s of a 40.8 s
   chat, 30%. *Measured:* `tool.started` → `approval.resolved` on the live chat.
4. **Readiness re-reads, in seconds.** A full re-read takes 4.7–7.9 s, at most every 60 s while something asks
   (from the code's `maxAgeMs`, not observed: a re-read happens only when a caller asks). opencode alone
   takes 3.5–5.3 s. *Measured:* timed through `harnessInfos` (above). How often is from the code (`maxAgeMs`).
5. **ion's tool lists, in tokens per session.** ion chief's is 6,859 characters, a project ion's 4,460, a chat's
   3,683. That's about 0.9–1.7k tokens each time a session starts. *Measured:* characters of `tools/list`; tokens are
   characters ÷ 4.

**This order isn't settled.** Re-measure it on stamped usage before Tasks 3–4 rely on it: a week of real use, read
from the user's real ion home, with purposes. Until then, the top place is "judge and checks together", not "the
judge".

Not measured, since none ran in any session I could read:

- `dream` (Dream is off by default; 0 `memory.dreamed` events);
- `answers`;
- the nightly `checks`.

The briefing and handoff briefs cost 0 model tokens (code read).

## Concerns found while measuring

- **ion's brain fell back to an agent marked Avoid.** opencode's free use ran out on the first message, and ion chief's
  and the project ion's turns went on Claude Code (Opus 5.5) although Claude Code was marked Avoid. That was 2 turns
  and 101,619 tokens, nearly all cached context (10 input and 379 output tokens reported). The rest of the session ran
  with Claude Code and Codex hidden from the daemon: `CLAUDE_CONFIG_DIR` and `CODEX_HOME` pointed at empty folders,
  and nothing was signed out. This fallback existed before this change. Fixing it belongs in its own change.
- A report turn gets the same 9 tools as a project ion's turn, although it "writes nothing and starts nothing". It's
  1.1k tokens it may not need.
