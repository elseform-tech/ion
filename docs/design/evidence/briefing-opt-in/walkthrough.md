# Daily briefing opt-in

## Verification

- Packaged arm64 macOS app based on main at `f674fd5a` with the briefing patch, using a fresh isolated Ion data folder. Settings → More settings → Notifications showed Daily briefing off. Clicking the switch turned it on, then a second click restored off.
- Focused Vitest suite: 115 tests passed. It covers the configuration default and explicit opt-in, a day with only worker completions, a briefing with questions waiting, and separately scheduled reports. These checks use synthetic data.
- The worker-only case writes no briefing record or chief chat message. An enabled briefing with a question still posts once.

- Live read-only chief synthesis used a synthetic checkout record. The final successful run used Claude Code Opus 5.5 after the configured opencode was still being discovered on a cold start. Chief surfaced a shipping decision, reported that no test pass was recorded, and suggested verifying Android checkout. The scheduled report started no additional worker.
- Restarted the daemon and reopened Ions in the native build. It still showed one briefing for that day.

## Evidence

- [Daily briefing off in the packaged macOS app](daily-briefing-off-macos.jpg)
- [Synthesized briefing in the chief chat](reasoned-briefing-macos.jpg)

## Design Lab

The Notifications example uses the same default and labels as the app, including Updates · Per project. See the [Design Lab](../../ion-design-lab.html).
