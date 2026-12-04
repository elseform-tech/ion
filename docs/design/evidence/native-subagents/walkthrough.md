# Native subagents in the chat workspace

## Verification

Linux cloud checkout based on workspace subagents PR #101 (`410eb07`). The schema, daemon, CLI, desktop and
adapters built. The targeted schema, adapter and timeline suites passed 165 tests. They cover parallel calls, late
tool input, foreign session updates, out-of-order start and tool events, model verification, failure summaries,
and background acknowledgments. Retry closes only native rows from the prior attempt. A late outcome from a prior
Claude execution does not overwrite the resumed execution.

The synthetic tour chat **Review the checkout docs** can be reopened after refresh. **Open Refund review** focuses the
completed row with its reported model and findings. **Open Documentation review** focuses the row whose status is
Unknown, with the time it was observed. Expanding Work and **Review the docs** shows the raw result beside the Unknown
row. The completed refund review folds into its shortcut.

The provider fixtures use [opencode 1.19.6 ACP tool frames](https://github.com/anomalyco/opencode/blob/f4e363c8295fa90a03dddc451882fffe8fbce357/packages/opencode/src/acp/tool.ts)
and its [Task results](https://github.com/anomalyco/opencode/blob/f4e363c8295fa90a03dddc451882fffe8fbce357/packages/opencode/src/tool/task.ts),
the Claude Agent SDK 0.3.332's task frame types, and Grok Build 1.0.92's `spawn_subagent` documentation.
Grok's default background acknowledgment and opencode's detached acknowledgments leave the child's status Unknown.
Neither establishes that the child finished. Claude and Grok do not report a verified child model in these frames.

The tour uses simulated provider events. It ran in a detached Linux scratch checkout with the separate Linux
sandbox/worktree fixes and a scratch-only keychain fixture. Live native adapter behavior and native macOS remain
unverified.

## Evidence

[Simulated browser tour at 1440 × 900](tour-1440.png)

[Simulated browser tour at 900 × 700](tour-900.png)

## Design Lab

The workspace scenario adds an Unknown row with its last observed duration. The icon, label, and detail layout match
the app proof at both widths.
