# A project ion continues its own worker

## Verification

A live opencode Go DeepSeek V4.1 Flash project ion started one worker in a disposable Orchard Release repository. The worker wrote `milestone-five` to `release.txt` in its worktree. After restarting the daemon, a follow-up to the project ion changed that file to `milestone-seven` in the same worker chat and worktree. The project still had one worker.

Service and MCP tests verify the reused worker, the original user request in Auto, rejection of user-owned or cross-project chats, chief's project boundary, and preservation of an unanswered question. Tests also recover the project ion's specific offer after restart and accept an immediate yes. An older request by itself cannot authorize a continuation.

The full Orchard Crossing stress run produced a five-lane playable that passed its rule checks, then resumed the same worker after restart. The worker finished but the two seven-lane finish checks failed. The stock routine passed in the same run and the test runner reported no leftover ACP process.

The adapter regression test confirms a cancelled ACP model probe exits before returning. The macOS sandbox reader releases its exit listener on shutdown. A refused reviewer glob gives a direct read-only recovery step. The security checks still deny writing, the web, other projects and ion's own files.

## Evidence

- [Live daemon and worktree verification](live-opencode.txt)

## Design Lab

The project ion uses the existing chat link and the worker uses its existing transcript and Work block. The change reuses those views and adds no screen or control.
