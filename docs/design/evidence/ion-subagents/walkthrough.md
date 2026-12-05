# Subagent conversations

## Verification

On packaged arm64 macOS, select an avatar below a parent chat. The small Subagents label
and the avatar strip share one row. The selected reviewer shows its reported model, the task
sent by the parent, and its visible replies in chat bubbles. Expand the main chat's Work
component inside the subagent conversation to see timed thinking, tool names, and the
reported targets. Working starts when a tool is reported. Replying means visible text is
being generated.

Signed-in opencode DeepSeek V4.1 Flash Free and Grok 4.7 Fast each reviewed a seeded refund
bug in a disposable worktree. Both found that `refundableCents(1000, 1200, 50)` returned
−200 instead of 0. I ran the tests independently. One reproduced the failure and one
passed. Applying the recommended clamp to a separate disposable copy made both pass.

The final opencode rerun showed a search for `**/refund*.mjs` and reads of `refund.mjs` and
`refund.test.mjs` inside one expanded Work block, alongside thinking durations and the
reported model. The adapter regression covers opencode reporting its target after the tool
name. In plain chat, a separate signed-in opencode run executed `node --test refund.test.mjs`.
Expanding Worked showed that exact command, and the reply matched the independently
observed one-pass, one-fail result.

| Model | Parent start to delegation | Child launch to first tool | Child duration | Whole CLI turn |
| --- | ---: | ---: | ---: | ---: |
| opencode DeepSeek V4.1 Flash Free | 7.2 s | 4.3 s | 13.8 s | 24.8 s |
| Grok 4.7 Fast | 19.7 s | 3.4 s | 24.1 s | 48.6 s |

These are single observations for the same seeded review. The parent phase includes tool
discovery and the decision to delegate. No provider latency baseline was measured.

In a separate eight-reviewer fixture, Chromium at 1440 × 900 and 900 × 700 checked all
eight bounds, exact selection, all three avatar animations, and reduced motion. The compact
and wide macOS captures show the avatar layout before the final Work block update.
Daemon tests check redaction of the child gate key, tool and reply order, and that raw tool
inputs and reasoning text stay out of the conversation. The recorder bounds transcript size.

Older Ion-launched runs can reopen their saved task and final reply. Provider-native child
conversations depend on the events those providers expose.

## Evidence

- [Live refund reviewer with tool targets and thinking times](live-review-tool-targets-macos.jpg)
- [Live plain-chat test command](plain-chat-command-macos.jpg)
- [Earlier wide eight-avatar fixture](avatars-eight-macos.jpg)
- [Earlier compact eight-avatar fixture](avatars-compact-macos.jpg)

## Design Lab

The [workspace scenario](../../ion-design-lab.html#workspace-scenario) matches the avatar
header, message bubbles and expandable Work block. The
[avatar study](../../ion-design-lab.html#worker-avatar-study) shows eight silhouettes and lets
the reader replay the completion animation.
