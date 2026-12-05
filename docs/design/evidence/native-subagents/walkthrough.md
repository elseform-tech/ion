# Subagents launched by coding agents

## Verification

I used signed-in providers against a synthetic README in an isolated worktree. opencode
DeepSeek V4.1 Flash Free used its native Task tool. Grok 4.7 Fast used its foreground
spawn tool. Claude Code used the native Agent tool. All three produced a correlated
started event and completed with `orchid-native-47`. opencode also reported its
actual child model. Grok and Claude did not supply a correlated child model on these runs.

In a separate Grok launch, the provider accepted a background dispatch and the parent
finished before a child result arrived. The stored event and the native app both showed
Unknown. The launch still appears in the parent Work block. The test stopped the
isolated daemon after checking the rows.

In packaged arm64 macOS Ion, the opencode and Grok background avatars each opened
the matching conversation and received selection focus. The compact transcript uses
the same task and reply styling as Ion-launched subagents. A provider-native child
conversation shows whatever the provider reports. The focused run passed 162 tests,
including provider correlation, retry, and unavailable-outcome scenarios.

## Evidence

- [Live opencode child with its reported model and result](opencode-native-model-macos.jpg)
- [Live Grok background dispatch with Unknown outcome](grok-background-macos.jpg)

## Design Lab

The [workspace scenario](../../ion-design-lab.html#workspace-scenario) includes an
Unknown child alongside completed and failed child conversations. The same avatar strip
and selection treatment apply to all statuses.
