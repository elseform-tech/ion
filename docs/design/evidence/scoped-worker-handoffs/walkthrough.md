# Scoped worker handoffs

## Verification

Native macOS arm64 build from main base `a8439810` with the scoped handoff patch.
Ion chief and two live Codex GPT-6.2-Sol workers ran against synthetic projects on December 9, 2026.
From Ions, send one request with two Markdown-listed assignments, a separate reporting prefix per project,
and an explicit shared read-only constraint.
Open each delegated chat and expand its work block to see the command.

The daemon recorded exactly two worker chats. In each chat the sent message contained its own assignment,
its own reporting prefix, and the shared constraint. The sibling assignment and launch instructions were absent.
Both workers returned the expected first line and all four Git checkouts were clean.

| Project | Start UTC | Finish UTC | Command | Result |
| --- | --- | --- | --- | --- |
| birch-ledger | 15:58:23.064 | 15:58:35.652 | `head -n 1 fixtures/ledger.txt` | BIRCH-ONLY Birch ledger verified |
| granite-catalog | 15:58:26.870 | 15:58:39.531 | `head -n 1 fixtures/catalog.txt` | GRANITE-ONLY Granite catalog verified |

The worker sessions overlapped for 8.782 seconds. The isolated desktop app and daemon were closed after capture.

## Live orchestration evals

The two-project, three-project and two-chats-in-one-project fan-out cases passed
on OpenCode's default free model (9 of 9 runs) and Grok Build (3 of 3 runs).
No runs took tools outside Ion or recorded writes by either orchestrator.
The OpenCode Go attempts fell back to Grok and were excluded. The free-model
run produced successful case results, then detected a temp folder left by a
concurrent CLI test during teardown.

## Evidence

- [Ion chief's request and completed worker cards](chief-results.jpg)
- [Birch Ledger worker brief, command and reply](birch-worker.jpg)
- [Granite Catalog worker brief, command and reply](granite-worker.jpg)

## Review follow-up

A second native scenario paired a Birch Ledger edit with a Granite Catalog audit.
The audit's indented read-only line stayed in the Granite worker's actual message.
The Codex GPT-6.2-Sol workers overlapped for 12.785 seconds.
An independent Git diff found exactly one added line in Birch's worker checkout.
Granite's worker checkout and both source projects stayed clean.
Ion's recap could see the worker's report but had no changed-file event for the shell edit.

- [Birch Ledger edit assignment and result](review-birch.jpg)
- [Granite Catalog audit with its own read-only constraint](review-granite.jpg)

## Design Lab

The existing chat bubbles, work disclosure and Ion worker cards still show the same layout.
The patch changes the text the daemon hands to each worker.
