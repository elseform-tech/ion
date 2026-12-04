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
That tour seeded the chat and stopped at a later keychain step. Native macOS and live-agent
verification remain open. The browser check exercised the actual app and daemon with simulated
agent output.

## Evidence

- [900 × 700 chat and question](question-choices-900x700.png)
- [1440 × 900 chat and question](question-choices-1440x900.png)

## Design Lab

The Lab's agent question now includes longer sample trade-offs. The Lab and the app share the
wrapping and scrolling styles. The standalone mockup also wraps long trade-offs.
