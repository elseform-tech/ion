# A project ion continues its own worker

## Verification

A live opencode Go DeepSeek V4.1 Flash project ion started one worker in a disposable Orchard Release repository. The worker wrote `milestone-five` to `release.txt` in its worktree. After restarting the daemon, a follow-up to the project ion changed that file to `milestone-seven` in the same worker chat and worktree. The project still had one worker.

Service and MCP tests verify the reused worker, the original user request in Auto, rejection of user-owned or cross-project chats, chief's project boundary, and preservation of an unanswered question.

## Evidence

- [Live daemon and worktree verification](live-opencode.txt)

## Design Lab

The project ion uses the existing chat link and the worker uses its existing transcript and Work block. The change reuses those views and adds no screen or control.
