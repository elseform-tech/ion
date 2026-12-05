# Event-triggered project routines

## Verification

Built the desktop, daemon, and CLI from `codex/ion-routines` on top of `f5bfb60`. On Linux in
Chromium, created a failure-triggered work routine with the CLI in a synthetic storefront project.
Sent a chat on the fake agent that failed after its retry, then restarted the daemon. The new
worker finished and Activity showed both the enabled trigger and the completed run.
The daemon's `routine.ran` event had a source ID that resolved to the failed chat's final
`run.finished` event. A second restart kept one routine run.

At 900 × 700 and 1440 × 900 the event is readable beside Run now and Pause. It has no dated
next run. In Settings at 900 × 700, selected **When a chat succeeds** through the event picker
and saved a second routine. It appeared in Settings and in the CLI list.

That Linux demo used a simulated agent and ion's fallback for an unavailable sandbox helper.

On 5 December, a native arm64 macOS build from `52b1499e` with the indexed chat lookup patch and main at
`70f936ec` used a synthetic checkout and live opencode DeepSeek V4.1 Flash Free. A successful user chat triggered
one worker. The worker read the fixture marker and the daemon retained one linked `routine.ran` after restart.
At 1280 × 787, Activity showed When a chat succeeds and one Done entry, which opened the completed worker chat.
The project ion then used live Grok Build with Grok 4.7 Build Fast configured to add a separate failure trigger.
The CLI listed both triggers and the chat count stayed at two after the project ion added it.

The focused scheduler tests cover event replay, filtered chats, pauses and quotas. A regression test verifies
that matching a new outcome does not list the full chat catalog.

## Evidence

- [Event routine and completed worker at 900 × 700](event-routine-900x700.png)
- [Event routine and completed worker at 1440 × 900](event-routine-1440x900.png)
- [Choosing a chat event in Settings at 900 × 700](event-picker-900x700.png)
- [Native Activity with the completed live worker](activity-routine-event-native.jpg)
- [Native project ion saves the failure trigger](project-routine-event-native.jpg)

## Design Lab

The Activity example now shows a supported chat-failure event, with Run now and Pause. Settings
uses the existing schedule controls and adds an event choice beside them.
