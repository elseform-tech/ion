# Subagent conversations

## Verification

On the packaged arm64 macOS build from PR #101, select the avatar below a parent chat.
The Subagents panel opens and focuses the same avatar. The panel places the task near the
right edge and the subagent replies near the left. Reported tool names appear in order between
the message bubbles. The name, reported model and status sit on the panel surface.

The signed-in **Grok 4.7 Fast** child ran in a disposable storefront worktree. Its parent sent the
task “Read README.md and return the verification marker.” The child replied, called List and Read
in that order, then returned `mint-review-64`. The parent returned the same marker.
**opencode DeepSeek V4.1 Flash Free** also reported Read and returned the same marker.
The two parent runs reported $0.1307 and $0.0000 respectively.

A scripted fixture showed eight distinct shapes and colors. I clicked the eighth avatar from chat
and then the first at compact width. The first remained visible and selectable throughout.
The same fixture in Chromium at 1440 × 900 and 900 × 700 checked all eight bounds, exact selection,
chat bubbles, and CSS animations for thinking, working, and completion. With reduced motion all
tested avatar motion was disabled. The daemon regression test verifies that reasoning text, raw tool
inputs and the child gate key never enter the recorded conversation.

Older Ion-launched runs can reopen their saved task and final reply. Provider-native child
conversations depend on the events those providers expose.

## Evidence

- [Live Grok reviewer in the native Mac app](avatars-live-grok-macos.jpg)
- [Eight-avatar fixture in the wide native Mac app](avatars-eight-macos.jpg)
- [Eight-avatar fixture in the compact native Mac app](avatars-compact-macos.jpg)

## Design Lab

The [workspace scenario](../../ion-design-lab.html#workspace-scenario) now uses the same avatar
strip and flat, bubble-based conversation at both sizes. The [avatar study](../../ion-design-lab.html#worker-avatar-study)
shows eight pixel faces and lets you replay the completion animation.
