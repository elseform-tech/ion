# Connected Apps and chat performance

## Verification

December 16, 2026. macOS arm64 Tauri debug shell, isolated development server on branch codex/ion-performance after 23e47480. The 1280 × 787 window used scripts/tour.sh with simulated projects, agents and credential states. No key was entered and no live account was connected.

Opened Home and Settings, then Connected Apps. The gear remains visible after removing the profile icon. The first pass clipped the package menu. Moving Finish setup into the existing row fixed the overflow. Opened tour-kit, expanded Add key, verified the field was a secure text field via macOS accessibility and dismissed it. Selected GitHub and verified zero of one parts enabled before consent. This verifies the setup UI. It does not establish a successful provider login.

## Evidence

[Home](home.png) · [Connected Apps](apps.png) · [Install review](review.png) · [Silent native recording](setup.webm)

## Design Lab

The Connected Apps screen replaces the separate extension tabs with search, category, chat creation, two optional packages and installed rows. The design lab uses the same local official marks. Home keeps Settings without a profile button.

## Live worker checks

The synthetic worker scenario asked for a Connected App, then instructed the agent to leave it inactive. The test inspected the package, missing credential, chat link and worktree. A second scenario checked a question and follow-up decision. Both passed on opencode with opencode-go/deepseek-v4.1-flash, Grok Build and Codex using their configured defaults for the latter two. The initial Codex teardown reported leftover processes. A rerun with isolated agent discovery and pending checks awaited passed both cases and exited cleanly. Claude Code Haiku required sign-in. Free opencode reached quota. No live OAuth or key submission was tested.

A first live attempt exposed a missing registration for the worker app tool. Regression tests now cover exact tool names and reject lookalikes. Native search also showed agent entries unrelated to the query. The filter now applies to those entries too. The missing local command case verifies it stays out of the gateway even after consent. The isolated CLI returned exit code 0 for --help, status, projects, chats and questions.

## Checks and limitations

Local pnpm check and pnpm build passed. The full tour at both requested sizes and a complete visual comparison remain unverified. Earlier live routing trials passed an ambiguous pronoun to a worker and missed a valid MUST NOT restriction during scoring. The updated routing and scoring tests passed 94 cases. The full live orchestration score is pending.

```text
@ion/daemon:test: Tests 2406 passed | 29 skipped (2435)
@ion/desktop:test: Tests 483 passed (483)
@ion/cli:test: Tests 126 passed (126)
Tasks: 40 successful, 40 total
Build: 13 successful, 13 total
```

The phase measurements and repeat samples are in `docs/performance/README.md`. The app and test sources were built from 3039e641.
