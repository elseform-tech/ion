# Daily briefing opt-in

## Verification

- Packaged arm64 macOS app based on main at `f674fd5a` with the briefing patch, using a fresh isolated Ion data folder. Settings → More settings → Notifications showed Daily briefing off. Clicking the switch turned it on, then a second click restored off.
- Focused Vitest suite: 115 tests passed. It covers the configuration default and explicit opt-in, a day with only worker completions, a briefing with questions waiting, and separately scheduled reports. These checks use synthetic data.
- On a quiet day, one chief message says “Nothing needs your attention today.” Incidental worker completions produce no roll call, and a quiet briefing makes no model call.

- Live read-only chief synthesis used a synthetic checkout record. The final successful run used Claude Code Opus 5.5 after the configured opencode was still being discovered on a cold start. Chief surfaced a shipping decision, reported that no test pass was recorded, and suggested verifying Android checkout. The scheduled report started no additional worker.
- Restarted the daemon and reopened Ions in the native build. It still showed one briefing for that day.
- In a controlled daemon test, the writer lost its agent on the first attempt. The next scheduled check produced one synthesis. A second failure settled the day with no post.
- In a native macOS window connected to the current daemon, chief showed the quiet-day line as a normal chat message. The isolated test recorded one scheduled briefing and zero worker chats.
- The conversational eval passed with opencode Go DeepSeek V4.1 Flash and Grok Build. Each surfaced the fee decision, attributed the unrun test to the worker, kept Android open, gave a next step, and produced a single brief across restarts without internal codes.

The privacy checks verify that a disabled personal or project scope contributes no to-do or suggestion names to the model. Free-form Dream notes stay in Memory. A draft is discarded if memory access changes during the turn. To-do reminders still go directly to the user on their own schedule.

## Evidence

- [Daily briefing off in the packaged macOS app](daily-briefing-off-macos.jpg)
- [Synthesized briefing in the chief chat](reasoned-briefing-macos.jpg)

- [Quiet-day native and daemon observation](quiet-day.txt)

## Repeatable live eval

```sh
ION_LIVE=1 ION_BRIEFING_EVAL=1 pnpm --filter @ion/daemon exec vitest run src/evals/briefing.test.ts --silent=false
ION_LIVE_GROK=1 ION_BRIEFING_EVAL=1 ION_BRIEFING_AGENT=grok-build pnpm --filter @ion/daemon exec vitest run src/evals/briefing.test.ts --silent=false
```

## Design Lab

The Notifications example uses the same default and labels as the app, including Updates · Per project. See the [Design Lab](../../ion-design-lab.html).
