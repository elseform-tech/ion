# Model picker stays above the composer

## Verification

Built native arm64 macOS debug apps from main at 715294c7 with the picker patch, using an isolated ion home. The 900 × 700 window reproduced the original path through the long opencode catalog and the Codex row lower in the Agent column. Automatic stayed at the top after switching. Clicking GPT-6.2 Astra updated the composer pill. Clicking Automatic directly restored it. The wide app, configured for 1440 × 900 and constrained to 1440 × 787 by the host, also showed Automatic and both GPT-6.2 rows together in a fresh chat. Both catalogs came from installed live agents. This check selected models without sending a verification prompt.

The regression test models a composer within a clipped first-run pane. The panel height is computed from the pane edge and stays stable when an agent's catalog arrives.

A separate chat in the same isolated daemon ran `opencode/deepseek-v4.1-flash-free`. Ion recorded `ION-A` and then `ION-A-B` after a follow-up that depended on the first reply. Both runs completed in the same provider session. The CLI's `--help`, `status`, `projects`, `chats`, and `questions` also returned successfully.

## Evidence

[Automatic and GPT-6.2 models in the narrow native app](codex-and-automatic-900x700.jpg)

## Design Lab

The three columns keep the same panel height as the agent changes. Automatic stays above the scrolling Agent list on a new chat. The Model and Effort columns scroll inside the panel.
