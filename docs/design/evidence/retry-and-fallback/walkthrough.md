# Retry-After and conversation handoff

## Native verification

December 9, 2026. macOS arm64 debug build from main base `888ce43b` with the retry and
conversation handoff patch. The app ran against its own daemon and a synthetic project.
The fixture injected the provider failures through the fake adapter. Ion's retry timer,
fallback routing, session handling and native UI used the normal application paths.

### Retry-After

Started the test chat with the Ion CLI and opened it in native Chats to watch the countdown
and the successful reply. The fixture supplied a 125-second Retry-After. The daemon
scheduled a 129.720-second delay and started the second attempt after 129.725 seconds.
It recorded two starts and a successful finish.

| Local time (Berlin) | Daemon event | Result |
| --- | --- | --- |
| 18:38:46.433 | `error` | `retryAfterS: 125` |
| 18:38:46.436 | `run.retrying` | `delayS: 129.720` |
| 18:40:56.161 | `run.started` | Second attempt |
| 18:40:56.171 | `run.finished` | Done |

### Conversation handoff

In Ions, sent a unique phrase to chief and another to the project Ion. For each, the
follow-up asked for the previous phrase without repeating it and triggered a primary
adapter failure. The daemon recorded a fake session, an invalidation and a new live
Codex session for each conversation with the configured Ion brain model, GPT-6 Astra. Codex returned `Cedar-lantern-521` to chief and
`Quartz-otter-784` to the project Ion. Both conversations displayed the switch to Codex.
Regression tests also cover withholding the earlier plan if the sharing scope changed.

The isolated app and daemon were closed after capture.

## Review follow-up

Reused the native app with the revised daemon and an isolated profile. In chief, sent a made-up
reference phrase while the synthetic project was shared. Disabled sharing in the test config,
ran a fresh turn, then sent a distinct phrase under the narrower scope. After the simulated
primary failure, live Codex returned `Lilac-heron-823` and reported the old phrase unavailable.
The event log recorded the scope change before the new session and showed the switch to Codex.

Regression tests cover the cutoff after a later session is saved, including older conversations whose
scope records predate the summary window, and keep the worker watchdog
from interrupting a scheduled retry. In-run retries stop when the minimum exceeds 15 minutes
because sleeping attempts occupy worker slots. Claude SDK quota resets continue to go through
the quota path, and the long transient retry evidence uses an injected Retry-After.

## Checks

`pnpm check` and `pnpm build` passed. The retry policy suite passed 11 tests and the Ion turn suite passed 57.

## Targeted live evals

- Grok Build passed the failed-worker follow-up on its single confirming run. It recorded zero writes and zero tools outside Ion.
- OpenCode Go returned a usage-limit error in all three attempts. OpenCode's default free model passed the continuity case three times, with zero writes and zero tools outside Ion.
- After review, OpenCode's default free model passed the continuity case three more times and Grok Build passed its one confirming continuity run. OpenCode Go again hit its usage limit.

## Evidence

- [Retry countdown in the native chat](retry-wait.jpg)
- [Successful second attempt](retry-complete.jpg)
- [Ion chief's reply after switching to live Codex](chief-fallback.jpg)
- [Project Ion's reply after switching to live Codex](project-fallback.jpg)
- [Chief's fallback reply after project sharing was removed](scope-fallback.jpg)

## Design Lab

The existing chat layout, retry countdown and provider-switch notice still apply.
The change is in the daemon's scheduling and the context it supplies to the new agent.
