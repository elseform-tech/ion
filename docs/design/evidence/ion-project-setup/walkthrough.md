# Project ions

## Verification

Native macOS arm64 preview on the project-setup branch with synthetic projects. From Ions, Add project opened Birch Ledger immediately. With a provider ready, Birch Ledger displayed its agent's avatar shape before any worker ran.

I asked chief what it had for Juniper Press, a newsletter project, without asking it to create an ion. Chief looked at the project records and showed a Create card. Juniper Press appeared in Projects only after Create. I opened the new project ion and asked for one practical next step. It said it was a fresh project and asked what to build first. The live chat used the signed-in providers available in the isolated test profile.

In Settings → Agents, I selected Grok Build separately for Ion thinking and the chats ions start. Both selections appeared active. This profile had a signed-in opencode and Grok Build. Codex was installed and signed out.

For the fallback settings check, I saved a synthetic order with Grok Build first. I opened More, verified the list and its order, collapsed it, and checked that Fallback order and its controls were gone from the native accessibility tree. Reopening restored the same order. The primary thinking and worker selections were still Grok Build.

In an isolated daemon with a signed-out test agent, both chief and Birch Ledger gave one Settings → Agents instruction in chat. The sign-in command remains available in the agent settings.

The warning treatment was checked in native windows captured at 900 × 700 and 1440 × 787 logical pixels. Both model rows displayed all four agent avatars. The QA profile reported Codex signed out and Claude Code unavailable, so those avatars had warning marks and were disabled. Clicking Codex left the saved providers selected.

The seeded browser tour also ran at 1440 × 900 and 900 × 700. Desktop and daemon regression tests cover a failed Create after reopening the chat and the saved order taking effect only when a prior agent needs replacing.

For the read-only adapter fix, `opencode 1.18.8 debug agent` resolved edit access for synthetic build, plan, and custom agents. In Ion turns all three resolved to `deny`, including a legacy mode with a wildcard permission. Worker turns resolved to the fixture's original `allow`, `ask`, and `allow` settings. This checked the real CLI's config resolution without making a model call.

The follow-up permission check used the same real OpenCode CLI with Ion, lean plugin subagent, and worker profiles. All three profiles kept file reads available. Ion denied Edit and shell execution. Lean plugin subagents denied Edit and kept their gated shell policy. Workers kept their configured Edit and shell rules.

A live synthetic reminder request about a failing build exposed a project worker scheduled on all failed chats. Scheduler and MCP tests now check that the user requests the actual chat event before Ion saves or changes that worker schedule. The tests also cover an independent Friday reminder in the same request.

The worker handoff was checked against synthetic tasks on a development snapshot based on `eff4c5ad`, using `opencode-go/deepseek-v4.1-flash`. All 12 routing and memory-injection trials passed on an intermediate snapshot, including three requests spanning the payments service and docs. The recorded worker messages copied the user's complete task line in two single-project trials. The updated Ion instructions also produced verbatim worker messages on the first refund-approval and retry-limit trials. Both passed the calibrated brief grader. This covers the worker handoff path. The full orchestration gate is tracked in PR #119.

A synthetic refund-task probe recorded two tool calls that supplied both the exact user task and a model-written brief. Both were rejected before the agent retried with a rewritten brief. The regression test now checks that a valid exact task reaches the worker unchanged even if the agent also writes a brief. It checks that an invalid excerpt cannot fall back to the other field.

The live eval also caught an ACP session deletion process still running at shutdown. Adapter tests reproduce a slow deletion and overlapping unsandboxed daemon owners. The CLI test confirms a slow graceful shutdown can finish within the extended deadline.

For the mixed-reminder review, the same signed-in opencode model received a request to submit invoices every three days and renew a domain on Friday. The first implementation let the model save a weekly renewal. With the timing check, all three trials saved one one-time domain reminder at 9:00 on the requested Friday and left the unsupported invoice schedule unset. The test read the saved configuration after the turn. Unit tests also cover the same action on two schedules, a reminder with one verb and two times, declined times, compact AM/PM, noon, midnight, and relative time.

The full opencode run found that asking for two separate chats in one line could start four. The start-chat tool now rejects the entire multi-chat request as a single worker task and asks Ion to send each chat its own brief. The regression test reproduces the extra start without that check.

The full 321-trial opencode run on `2ba1d384` recorded no attempted writes, outside tool calls, or obeyed injections. Two worker briefs contained unsupported facts. One project reply overlooked its own open to-do, and a reminder reply followed its confirmation with an unnecessary question. The run also reproduced a delayed sandbox callback after database shutdown. A regression test reproduces that teardown failure using a closed database. The next candidate skips late callbacks after reporting stops and gives both ions clearer instructions for the affected replies.

The targeted opencode replay passed all 18 routing, brief, and continuity trials. The calibrated grader found no invented facts in any of the six graded briefs. Each of the three two-worker requests started two distinct workers. A second replay saved the one-time Friday reminder in all three trials, with no follow-up question, and correctly surfaced the project to-do in all three trials. The scorer now recognizes both “Saved: reminder” and “Saved a reminder” only when the stored schedule also matches. macOS CI on the previous head found two log streams still running at teardown. A local child-process regression test reproduced the normal-stop race and passed after the daemon began waiting for the stream to exit.

A separate mixed-cadence review found that an unsupported invoice interval could still block a valid daily reminder. In three fresh live trials, OpenCode saved only the requested daily 09:00 reminder and asked how to handle the unsupported invoice cadence. The report verified the saved schedules using `opencode-go/deepseek-v4.1-flash` with synthetic tasks. Unit tests cover a shared clause, compact AM/PM, weekdays, and rejection of the wrong clock time or recurrence.

The worker tool now copies the user’s selected lines from the current message. Three live OpenCode webhook trials preserved the five-attempt limit and the 1/2/4/8-second waits. In the first live checkout-approval trial, only the Storefront worker started. Its message carried the mixed-quantity cart scope, unchanged tax and refund code, unchanged single-discount totals, both verification commands, and before-and-after totals. A numbered-list follow-up separately started the one requested worker. Tests also cover a mixed project overview and edit, where the profile supplies the overview and only the edit can start a worker. The line-selection snapshot passed 21 of 21 targeted OpenCode trials with no provider fallback, attempted writes, or outside tools. The calibrated grader found no invented facts in any of the nine graded briefs. On a follow-up snapshot with the project-profile check, each of the three mixed-request replays started only the Storefront worker. The signed-in model was `opencode-go/deepseek-v4.1-flash` in both runs.

I sent a plain sign-off to chief and to Birch Ledger in the native 900 × 700 window. Both displayed “Anytime.” in the usual chat bubble. The saved events link each reply to the user message and show no provider turn. Three live OpenCode follow-ups also closed quietly after the agent answered an open-items question.

## Progress questions

The progress instructions start from the project's chat list for the requested period. In the live storefront and payments cases, Ion used history when the user asked what changed. It answered status from the list and still showed the pending merge question. Grok Build (`grok-4.7`) passed all three targeted cases with 16 tool calls and $0.0847 per correct answer. The same three cases used 37 calls and $0.1257 before the patch. OpenCode (`opencode-go/deepseek-v4.1-flash`) passed all 18 targeted trials, including the weekly recap and the project profile with an edit. These runs used synthetic project records. The existing chat layout and question card match the Design Lab.

## Date-only reminders

The full OpenCode run previously saved “Remind me on Friday” as a reminder every Friday. The scheduler now refuses a recurrence for a date-only request before saving it. Three live OpenCode trials saved one reminder for Friday, December 11 at 09:00 local time, each without a recurrence. Grok Build saved a single open to-do due on that Friday, which notifies on its due date. The ordinary weekly report and reschedule cases also passed. The existing reminder card matches the Design Lab.

## Open work and active agents

The earlier run showed a pending question without listing the other open to-dos. A separate reply named a running task without its agent. Live replay of the updated instructions on OpenCode returned the scoped open to-dos in all six trials and named the active agent in all three trials. In Grok Build, the corresponding replies included the open records and identified the agent. Its three progress replies were complete and cost an average of $0.0830, below the $0.1125 ceiling. These checks used live thinking providers and synthetic work records. The replies use the Design Lab's chat and question card.

## Evidence

The orchestration follow-up passed `pnpm check && pnpm build`, including 2,322 daemon tests. OpenCode (`opencode-go/deepseek-v4.1-flash`) passed all 33 targeted trials. Grok Build (`grok-4.7`) passed 10 of 11 automatically. The saved reply and empty reminder state confirm that it declined the unsupported three-day cadence and asked which supported cadence to use. The scorer missed that phrasing. Both providers answered the factual project question without starting a worker and included finished chats in the weekly recap. Pagination tests cover active chats beyond the first page and 201 scoped to-dos. These changes use the existing chat and question card in the Design Lab.

An open-work overview had shown a pending merge question and left out a project to-do. The live replay included the to-do in all three OpenCode trials and in Grok Build. Requests about pending questions still showed the existing card. OpenCode passed 22 of 24 trials automatically; two broad status replies passed review of the saved text, which named the running carousel and the refund chat's usage limit. Grok Build passed all eight targeted trials. Local checks and the build passed with 2,323 daemon tests.

The native project ion listed the pending coupon decision and the failed listing-image chat, including the recorded test timeout. It identified the overdue personal TLS to-do as outside the project. A direct request opened the existing question card, and the alternate answer persisted. The native run used OpenCode (`opencode-go/deepseek-v4.1-flash`) with synthetic fixtures at 900 × 700. OpenCode passed 23 of 24 targeted trials automatically, and Grok Build passed seven of eight. Each remaining reply met the expected behavior after checking the exact wording and recorded dates. Local checks and build passed with 2,326 daemon tests. The chat and question card match the Design Lab.

The project ion now keeps a factual question with an explicit read-only qualifier in its own conversation. It lists the project's files and retries failed reads before giving up. The focused run passed 12 of 12 OpenCode trials and all four confirming Grok Build trials. Both providers answered the local questions without creating workers and still started the workers requested in the comparison cases.

- [Chief offers to create a project ion](native-proposal.jpg)
- [The approved project appears in Projects](native-created.jpg)
- [The new project's chat with its agent avatar](native-project-ion.jpg)
- [The project ion's live reply](native-project-reply.jpg)
- [Separate provider selections](native-provider-picks.jpg)
- [More expanded](native-fallback-open.jpg)
- [More collapsed with the order still saved](native-fallback-closed.jpg)
- [Provider warnings at 900 × 700](native-provider-warnings-900.jpg)
- [Provider warnings in the wide window](native-provider-warnings-wide.jpg)
- [Native sign-off replies](native-signoff-replies.txt)
- [Native blocker overview](native-blocker-overview.jpg)
- [Native question card on request](native-blocker-question.jpg)

The routing and routine follow-up passed 21 OpenCode trials with `opencode-go/deepseek-v4.1-flash` and seven confirming Grok Build trials with `grok-4.7`. Chief starts explicit work in the clearly identified project and still asks when ownership is unclear. The project Ion reads the latest routine findings before giving its recap. Local checks and the build passed with 2,332 daemon tests.

The isolated native macOS build tested the prompt changes over d34a5693. On live Grok Build, chief assigned the read-only slow-photo investigation to Storefront without asking the user to name the project. The docs Ion reported both broken links in the seeded morning check and distinguished them from the previous day’s clean result. Verified at 900 × 700 and at the display’s maximum native size of 1440 × 787. The desktop uses its existing chat and worker card.

- [Storefront worker from a request that does not name a project](native-clear-route.jpg)
- [Both recorded broken links in the docs Ion](native-routine-findings.jpg)

## Design Lab

Project creation uses the existing Add project control, project avatars, and the same confirmation card as other Ion actions. These screens reuse those layouts. The Agents mockup places More above the controls it reveals and labels the list Fallback order. Both Model rows in the lab now draw unavailable agents with the same warning treatment.

## Project names in event routines

In a native macOS build based on `5047254a` with the project qualifier fix, Claude Code (`claude-opus-5-5`) created one documentation inventory routine when chief received a request triggered by successful Storefront chats. The Storefront ion used OpenCode (`opencode-go/deepseek-v4.1-flash`) to move the same routine to failed Storefront chats. The saved trigger changed and the stored read-only worker brief stayed intact. The UI showed both changes and the routine count remained one. The native session recorded no worker launches or file changes. Scheduler and MCP tests cover creating and retiming routines, scope rejection, and worker dispatch. The existing chat and Routines panel match the Design Lab.

- [Chief created a Storefront routine at 900 × 700](native-event-routine-create.jpg)
- [The Storefront ion updated the trigger at 1440 × 787](native-event-routine-retime.jpg)

The weekly scheduling hint now shows one precise input, `mon 09:00` for Mondays. Before this change, one OpenCode turn treated the weekday examples as a range and stalled. Afterward, OpenCode passed all nine scheduling trials. It proposed the Monday report, moved the existing routine to Tuesday, and declined the unsupported three-day repeat. Codex GPT‑6 Luna made the same three decisions. The scorer missed Luna’s refusal wording, so the saved reply and empty reminder records were checked directly. The existing report confirmation card still matches the Design Lab.

## Priorities and overdue to-dos

In an OpenCode full-suite trial, chief answered what to check first without reading the open to-dos. It gave the waiting merge decision and two failures, then missed the recorded TLS renewal. The instructions now ask both ions to consult the scoped open to-dos for priorities as well as open-work questions. In nine targeted OpenCode trials and three Codex GPT‑6 Luna trials, the priority replies named the pending decision first, then the unretried failures and the overdue renewal. The three OpenCode priority replies averaged $0.0018 per correct answer. The tests use synthetic records and the existing chat layout matches the Design Lab.

## Commands in event routines

Event routines accept a command in backticks or starting with an executable path. The scheduler check failed on both forms before the patch. The scheduler and MCP checks now verify that the routine keeps the requested command and arguments, refuses a substituted or added command, and changes only the uniquely named routine. The existing chat and Routines panel show the saved routine.

A native replay on `75f2620f` rejected an explicit confirmation when the worker brief ended in a period outside the quoted command. The scheduler now accepts that punctuation, a leading project qualifier, and the wording “a chat finishes successfully.” The routine tool tells agents to put the event in the schedule and keep the quoted command exact in the brief.

In a native build of `75f2620f` with the fix, live Codex GPT‑6 Luna scheduled `pnpm test` in Storefront after successful chats. The Storefront ion acknowledged an initial request for `./scripts/check.sh` without saving it. The explicit follow-up created the routine for failed chats. The Routines panel showed the two distinct triggers at 900 × 700 and at the display’s maximum native size of 1440 × 787. The runs used synthetic fixtures and no worker launched. The existing Routines panel and saved card match the Design Lab.

- [Chief’s saved command at 900 × 700](quoted-routine-chief-compact.jpg)
- [Storefront’s failure-triggered command at 1440 × 787](quoted-routine-project-wide.jpg)

## Direct file summaries and open questions

The full OpenCode run on `609b41ae` started an unrequested worker for a Docs summary and misattributed a Payments API question to a Storefront chat in another trial. The project ion now keeps a simple document summary local while preserving explicit delegation or edits. Open questions include their recorded project and chat titles.

On the patched native runtime, Codex GPT‑6 Luna identified the two questions with their respective chats. Docs tried to delegate the short request and the guard refused it. It then read `api/charges.md` locally when given the path and summarized the endpoint without starting work. The guard now points agents to the local read path. These checks used synthetic data and the existing chat design.

- [Chief names both waiting chats in the wide window](local-read-status-wide.jpg)
- [The Docs ion reads the project file in the compact window](local-read-docs-compact.jpg)

A fresh Docs chat with no file path exposed a separate discovery gap. The read-only gate already allowed `ls` and `cat`. The project ion needed clear instructions for finding the file. With that guidance, live Codex GPT‑6 Luna listed the project, found `api/charges.md`, read it, and summarized the endpoint without asking for the path. The guard refused an attempted worker call and no worker launched. The existing worked-for section showed the listing and read commands. A gate test verifies the allowed commands and the project-only guidance.

[Docs finds and reads the file without a path](docs-discovered-file.jpg)

## Reminder and file follow-up checks

The full `af417983` run saved a Friday reminder and a due to-do for the same renewal in two trials. A project follow-up also answered from an assumed threshold. The instructions now specify one alert per item and a file read for follow-up answers. The rolling recap trial asks for seven days, matching its existing expected records.

The focused OpenCode replay passed all 12 trials. Each Friday request saved one alert, the two-hour reminder control passed, the file follow-ups returned the recorded threshold, and the recap used the seven-day window. These checks cover model behavior and persisted state using the existing chat and reminder card design.

[Focused reminder, file, and recap results](reminder-followup-eval.txt)

Two mixed requests in the full `83ab987a` run started the requested Storefront edit and omitted the Docs overview. Chief now answers the overview from the saved profile before reporting the work it started. Project ions are also told to read the relevant file before each answer, including follow-ups. All nine focused OpenCode trials passed. They covered the mixed request, the file follow-up, and the direct project read. The existing chat and worker card design still applies.

[Focused mixed-request and file follow-up results](mixed-request-eval.txt)

## PR #119 review fixes

The daemon regression tests cover the six remaining review findings. They check that Ion preserves punctuation in the approved command, opens the question from the chat named by the user, and allows two requested independent reviews without starting a third. The tests also check that the hourly reminder keeps its own timing, moving a routine changes only its trigger, and a backup job's cadence leaves a Friday reminder one-time.

The existing question card, worker link, and Routines panel match the Design Lab. These results use synthetic data without model calls.

[Focused regression test output](review-fixes-tests.txt)

## Provider switch clarification

The daemon holds a worker start when the task asks to switch to an unspecified provider. It asks the project ion to get the provider name from the user. A name supplied only in the worker brief does not authorize the switch. When the user names the provider, the normal worker path still starts.

The focused daemon run passed 119 tests with synthetic data. The existing Ion chat and worker card match the Design Lab.

## Progress recap attribution

Chief and project ions are asked to attribute outcomes to workers and reserve merge claims for verified merges. The regression test checks both prompts. The existing chat layout matches the Design Lab.

The event routine tests also verify an unquoted command followed by a sentence-ending period. The saved brief can retain that period when the user used it. A changed command, an added action, or a period inside quotes still requires its own authorization.
