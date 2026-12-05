# Ion factory stress evaluation

This suite uses the same daemon and commands as the app. Each case gets a disposable project, a clean Git branch, and new Ion data. A real model handles the ion and its workers. Independent probes score the resulting files and Ion events. The regular test suite uses a scripted game module to verify the scorer without contacting a model.

| Case | What the user asks | What passes |
| --- | --- | --- |
| Orchard Crossing | Ask chief to acknowledge the project ion's ownership. Ask the project ion to build an original crossing game. Restart after the first playable and change the finish from five lanes to seven. | First playable reaches five. The activity survives restart. The project ion continues the same worker's worktree, and the release reaches seven with the floor, collision, and lost rules intact. Chief creates no worker when asked only to confirm. |
| Lantern Shop | Build the same catalog, cart and local checkout twice, with the security reviewer disabled and enabled. | Same worker model in both arms. With the plugin enabled the backend records a completed security review. Independent probes check catalog pricing, order ownership, missing orders, invalid carts and aggregate quantity limits. The demo has no payment credentials, external service or real customer data. |
| Restock maintenance | Repair the same stale stock report twice. Ask the project ion manually in one copy. In the other, schedule the repair and restart Ion across its due time. | Both workers use the same model, repair the report, and preserve the source. The scheduled arm starts without a fresh user message, links its worker in Activity, and runs once across restarts. |

Run from the root of Ion on a host with a working Seatbelt or bubblewrap sandbox and a signed-in provider. Test artifacts are executed under a read-only, network-disabled OS sandbox and Node filesystem permissions. No model grades the code. Case evidence includes elapsed time, models, tool and question counts, reported usage where available, and whether the source checkout changed.

```sh
ION_FACTORY_EVAL=1 ION_LIVE=1 ION_FACTORY_AGENT=opencode \
  ION_FACTORY_MODEL=opencode-go/deepseek-v4.1-flash \
  pnpm --filter @ion/daemon exec vitest run src/evals/factory.test.ts --silent=false
```

For Grok, set `ION_FACTORY_AGENT=grok-build ION_LIVE_GROK=1` and explicitly set `ION_FACTORY_MODEL`. Set `ION_FACTORY_CASES=crossing,store,routine` to select cases and `ION_EVAL_OUT` to change the evidence folder from `.ion-evals/`. Set `ION_FACTORY_REVERSE=1` on alternating repeats to reverse the storefront and maintenance arms. The plugin arm installs only the pinned [security-auditor](https://github.com/anthropics/claude-plugins-official/blob/0222014ee4c005916dd3662a736fa3d0409b89ab/plugins/code-modernization/agents/security-auditor.md) part in that disposable Ion home. The rest of the plugin's parts stay off.

The companion [memory eval](memory-evals.md#effective-use-across-a-restart) checks actual application of a saved release decision after handoffs and restarts.

## Reading the results

A finished worker can still fail acceptance. A scheduled row can still lack a useful artifact. Installation without a finished child review is an incomplete plugin arm. Report each pair's outcome and extra time or cost, including failures and unreported usage. Use at least three matched opencode pairs and one Grok replication before treating a difference as a repeatable result for this fixture. A tie only shows the probes found no difference in that pair.

The crossing case measures two releases spanning a restart. It leaves sustained multi-hour or overnight work, interruption during an active tool, and persistence across a machine reboot unmeasured. Checking a page exists only verifies that a browser entry point was produced. Keyboard and touch play, cart navigation, and Activity layout need a native or browser walkthrough.

## Initial live results

December 5, 2026. macOS Seatbelt. The runs used synthetic repos and opencode Go DeepSeek V4.1 Flash.

| Case | Observation |
| --- | --- |
| Orchard Crossing | Chief left the project in charge. The project ion started one worker. The worker paused at an Auto permission question about an environment check and the first release did not finish in the time budget. A later run on the worker-continuation candidate passed all first-playable checks. After restart the project ion continued the same worker in the same worktree. It reported completion, but both seven-lane finish checks still failed. The routing worked and the release failed acceptance. |
| Restock alert | A real worker produced the expected `["amber"]` report. The due slot ran once after restart, Activity pointed to that worker, and the stock input stayed unchanged. A provider probe survived the test shutdown briefly and the test runner stopped it. |
| Lantern Shop | The first valid baseline passed all ten independent checks. The disposable consent store then let the official plugin install and start a worker. That worker paused at an Auto permission question before the review finished. A later matched pair completed both worker runs and the enabled security review. Each arm passed 9 of 10 checks. Both failed the check that the owner can read back the same order. Both rejected a different caller and an unknown order. The baseline took 82 seconds ($0.0105), the enabled arm 210 seconds ($0.0194). Ion recorded five allowed reviewer reads and three refused calls. These runs show the review executes in its read-only scope and give no evidence of improved storefront acceptance. |

The harness uses an in-memory consent store in its disposable daemon. When a shell command requires approval, it chooses Don’t allow and records the question. A need for a business decision still blocks acceptance. With a local checkout of the exact official plugin commit, set `ION_FACTORY_PLUGIN_REPO` to use the normal local-install flow.

A retest clarified that the order owner must receive the same public `{ id, totalCents }` object. Both arms passed all ten checkout checks, but the enabled arm produced no completed reviewer event, so the pair cannot measure the plugin's effect. The baseline took 124 seconds ($0.0118) and the enabled arm took 82 seconds ($0.0097). The runner stopped a leftover opencode process during teardown.

On the integrated worker-continuation build, the game passed every first-playable probe and resumed the same worker after restart. The resumed worker timed out before releasing the seven-lane change. The run recorded 36 tool calls and no approval questions over 466 seconds. Teardown reported no leftover ACP process.

A reviewer-first matched pair on the integrated build passed all ten checkout checks in both arms. With the plugin enabled, opencode completed two read-only security reviews, with 15 allowed reads and five refused calls in total. The reviewed arm took 313 seconds ($0.0380) and the baseline 87 seconds ($0.0141). Both used the same worker model, asked no approval questions, left the source unchanged, and passed teardown. This pair showed no checkout score gain and cannot establish the usual reviewer cost or security benefit.

With the same worker budget applied from the queued continuation, a later opencode run passed all first-playable and seven-lane release probes. Chief left the project ion in charge. The project ion started one worker, then resumed it after restart, and that worker updated the rules, browser entry point, and local tests in its existing worktree. The run took 296 seconds ($0.0339), made 42 tool calls, asked no approval questions, left the source unchanged, and passed teardown. This verifies one build and maintenance change across restart. It leaves sustained multi-hour ownership and browser playability unmeasured.


## Using routines for project maintenance

The clearest starting case is a small recurring task with a source of truth and a checkable result. Examples include refreshing generated release documentation, repairing a stale report, or preparing a dependency update for review. Give the project ion a path or input to inspect, a bounded change it may make in a worktree, and a command or independent check that decides whether the result is ready. Ask it to report the changed files, the check results, and any decision it needs. Keep security review scoped to the changed files and leave release approval with the normal review checks.

For example, schedule this after the weekly changelog cut. “Compare the generated release notes with the merged change list. Update the notes in a worktree if they are stale, then run the documentation check. Report the changed files and the result. If the check needs credentials or an approval, leave the change open and tell me what it needs. If the notes are current, say so in one line.”

The matched restock case measures whether the job starts and is verified without someone prompting it at the due time. Both arms include the same stale report and current stock input. The output check requires the corrected report and the original stock input. Record user messages and approval questions individually, elapsed time and reported cost, and whether Activity makes the outcome recoverable. The routine's one-time setup is separate from starts at each due slot. One synthetic interval can show removal of a manual trigger, with no estimate of real team hours saved.

For a team pilot, compare equivalent maintenance work over several weeks. Track missed intervals, time from work becoming due to a passing result, human minutes spent initiating or correcting it, repeat fixes, and cost per accepted result. Keep quality and security checks fixed between arms. Inspect failures and blocked tasks along with successes. For work that actually deploys, compare delivery speed alongside failures and rework. Use an independent test and review process for security-sensitive changes. [DORA delivery metrics](https://dora.dev/guides/dora-metrics/) · [NIST Secure Software Development Framework](https://csrc.nist.gov/pubs/sp/800/218/final)

The product claim to test is that recurring project work can begin when due and leave a verified result attached to the project. Offer that workflow first to teams already spending time remembering, dispatching, or checking repetitive project upkeep. Claims of faster workers, better security, fewer incidents, or substantial savings need repeated measurements in the customer's workflow.

### Maintenance comparison results

On the first matched opencode pair, the manual repair passed. The routine fired once through restart, but its worker failed before startup and left the stale report in place. Activity originally omitted that failure. [The walkthrough](../design/evidence/routine-launch-failure/walkthrough.md) shows the linked failed row after the fix. The test runner stopped two leftover provider processes in this attempt.

The routine-first repeat used opencode Go DeepSeek V4.1 Flash in both arms. Both produced exactly `["amber"]`, preserved the stock input and source checkout, and passed teardown. The routine produced one linked Activity entry across restarts. The manual arm's two approval questions were declined by the test's user simulator. Elapsed time includes setup and restarts, where applicable, and both arms include provider startup.

| Start | Fresh user messages | Approval questions | Elapsed | Reported cost |
| --- | ---: | ---: | ---: | ---: |
| Scheduled | 0 | 0 | 165 s | $0.0019 |
| Manual | 1 | 2 | 192 s | $0.0048 |

This supports a narrow demo claim. A routine can remove the per-run prompt and return the same checked maintenance artifact. The failed first pair establishes that a schedule can fire before delivery succeeds. The two pairs are too small to estimate typical reliability, elapsed-time savings, or cost savings.
