# Long question choices

## Verification

Built the desktop frontend and daemon from `codex/ion-questions` on top of `f5bfb60`. Opened the
storefront theme-upgrade question from **Needs you** in Chromium on Linux. The fake agent sent the
question through ion's MCP server. All three trade-offs fit in the card at 900 × 700 and 1440 × 900.
The first two use three lines in the narrow window and two in the wide window. The recommendation
and typed answer stay visible.

At 900 × 700, Escape collapsed the card and **Expand** opened it again. The first press of 2 focused
**Adopt the new default** and the second answered it. The composer became available and the daemon
recorded the answer. A separate Chromium layout check confirmed that a tall list scrolls within the
card and long unbroken words wrap at both sizes.

The stock Linux tour stopped when bubblewrap tried to mount the config file as a directory. The
screenshots use an isolated fake-agent tour through ion's fallback for a missing sandbox helper.
That tour seeded the chat and stopped at a later keychain step. The browser check exercised the
actual app and daemon with simulated agent output.

On 5 December, a native arm64 macOS build of `ab90849e` showed the synthetic upgrade question at
900 × 700 and at 1440 × 789 after zooming, the height available on the test Mac. All three trade-offs
were readable. Collapse and Expand preserved the question. Pressing 2 twice selected **Adopt the new
default**, enabled the composer, and recorded that exact choice in the daemon.

After the color fix, the native test showed the recommendation with a filled row before input.
The first press of 2 gave the second row the accent border and fill. The recommendation returned
to the ordinary background and kept a muted label. The daemon recorded **Adopt the new default**
after confirmation. A browser check asserted the computed colors, focus, and submitted answer.
The regression test also covers clicking an option while a different one has keyboard selection.

Live `opencode/deepseek-v4.1-flash-free`, Grok Build `grok-4.7-build-fast`, and Claude Code
`claude-haiku-5-5` each produced three trade-offs, from 282 to 449 characters. At 900 × 700 and
1440 × 900 in Chromium, all three choices wrapped without horizontal overflow. Clicking the
second option sent **B Adopt the theme default** each time. The daemon recorded all three answers.
The Claude Code run also surfaced a separate sandbox notice about its plugin store. The question
flow completed without allowing that write.

## Evidence

- [900 × 700 chat and question](question-choices-900x700.png)
- [1440 × 900 chat and question](question-choices-1440x900.png)
- [900 × 700 native macOS](question-native-narrow.jpg)
- [1440 × 789 native macOS](question-native-wide.jpg)
- [A non-recommended choice highlighted on native macOS](question-native-selected.jpg)

## Design Lab

The Lab's agent question now includes longer sample trade-offs. The Lab and the app share the
wrapping, scrolling, and selection styles. The standalone mockup also shows the recommendation
yielding to the active choice.
