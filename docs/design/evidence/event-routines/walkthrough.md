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

The demo used an isolated synthetic daemon with ion's fallback for an unavailable sandbox helper.
The stock Linux setup fails when bubblewrap tries to mount the config file as a directory. No
authenticated agent ran. The native macOS tour, local Mac walkthrough, and live ion evals remain open.

## Evidence

- [Event routine and completed worker at 900 × 700](event-routine-900x700.png)
- [Event routine and completed worker at 1440 × 900](event-routine-1440x900.png)
- [Choosing a chat event in Settings at 900 × 700](event-picker-900x700.png)

## Design Lab

The Activity example now shows a supported chat-failure event, with Run now and Pause. Settings
uses the existing schedule controls and adds an event choice beside them.
