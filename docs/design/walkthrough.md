# ion walkthrough

Use this index from a repo checkout to see what was exercised, on which platform, and with which kind of agent.
Each entry records its own build and limits.

| Flow | Evidence |
| --- | --- |
| Startup and retry | [Native macOS walkthrough](evidence/ion-startup/walkthrough.md) and [recovered first run](evidence/ion-startup/04-startup-recovered.jpg). |
| Signed desktop update and daemon restart | [Signed update walkthrough](evidence/app-update-smoke/walkthrough.md) and [macOS and Ubuntu daemon handoff](evidence/app-update-smoke/restart-handoff.txt). |
| Update control in the rail | [Available, downloading, and ready to restart](evidence/app-update/walkthrough.md). |
| Update indicator | [Indicator with no eligible update](evidence/update-indicator/walkthrough.md). |
| Model picker | [Automatic and live Codex models](evidence/model-picker/walkthrough.md). |
| Questions | [Long choices, selection, and submission](evidence/question-choices/walkthrough.md). |
| Plugin commands | [Worker chat verification](evidence/plugin-commands/walkthrough.md). |
| Toolchain | [Node, TypeScript and ESLint verification](evidence/toolchain/walkthrough.md). |
| Workspace Terminal | [Native shell and chat worktree](evidence/open-terminal/walkthrough.md). |
| Desktop packages | [Relocated native app and packaged runtime](evidence/desktop-distribution/walkthrough.md). |
| ion chief and project ions | [Delegation cards](evidence/ions-conversation/delegation.jpg), [worker brief](evidence/ions-conversation/live-worker-brief.jpg), [live result](evidence/ions-conversation/live-result.jpg), and [direct project-ion reply](evidence/ions-conversation/direct-project-reply.jpg). [PR #91](https://github.com/elseform-tech/ion/pull/91) provides context. |
| Reminders from ion chats | [Native reminder walkthrough](evidence/plan-28-reminders/walkthrough.md) and [scheduler proof](evidence/plan-28-reminders/scheduler-proof.txt). |
| Scheduled project work | [Native work routine walkthrough](evidence/plan-28-work-routines/walkthrough.md) and [automatic stock audit evidence](evidence/plan-28-work-routines/stock-count-audit/clock-and-worktree-proof.txt). |
| Quota, model selection, and delegation | [Plan 25 acceptance results and remaining checks](../research/live-usage.md#native-acceptance-check). |

## Run the tour in a cloud checkout

Install the frozen dependencies with Node 24 and pnpm, then run the seeded tour from the repo root.

```sh
pnpm install --frozen-lockfile
pnpm build
bash scripts/tour.sh
```

Open the URL printed by the tour in the task's browser. The URL includes a disposable local token.
Use `bash scripts/tour.sh fresh` or `bash scripts/tour.sh fresh none` for first-run states.
If you set `ION_TOUR_HOME` or `ION_TOUR_APP`, use the same values when you run `bash scripts/tour.sh stop`.

Use the [Design Lab index](README.md) for prototypes and the [walkthrough evidence format](walkthrough-ci.md) for
PR verification. Record the build, viewport, agent or fixture, and outcome. Keep native macOS and live provider
checks open when the cloud environment cannot exercise them.
