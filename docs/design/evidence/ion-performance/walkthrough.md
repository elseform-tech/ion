# Connected Apps and chat performance

## Verification

### GitHub account precedence and Playwright

December 18, 2026 · macOS arm64 · Ion Tour .81 and .82 · 4a2b9f13 plus local changes. Ask chief, the shop ion and plain chat to count public repositories in elseform-tech, then repeat with @GitHub. DeepSeek, Grok and Codex each returned 2 in both cases on .81. All 18 answers used one GitHub search through Ion, without delegation. Expand Worked for to inspect the route.

Two expired sessions renewed automatically on this Mac. After restart, the existing approval still worked and a separate metadata check matched the one selected private repository. In six live tests with an unfinished connection on .82, all three models directed users to Installed without calling tools. The report includes the earlier failures.

Playwright ran in plain chat without a key or restart on .82. A local page generated a different title on every visit. DeepSeek, Grok and Codex each returned two matching titles, with and without @Playwright. Grok needed tool discovery. It failed twice when the prompt forbade other tools and succeeded with an ordinary question. Chief and shop require a worker for browser access.

The .82 workers misread a request to start a chat. One delegated again and the other tried to launch another chat from the shell. Ion now tells the worker that routing is complete. Repeat both requests on .83. Codex and opencode each used one Playwright navigation, made no shell calls or further delegations and left the shop worktrees clean. Chief reported both matching titles. The local server verified the request path independently because the report omits the URL.



### GitHub reads after restart

December 18, 2026 · macOS arm64 · Ion Tour .80 · 611af677 plus local changes. Chief and plain chat each answered 2 after one live search without a mention or delegation. When opencode hit its limit, Codex answered in chief. In the project ion, Grok initially stopped during discovery. After the fix it reached GitHub on both attempts and explained the rejected lookup.

A separate profile on this Mac matched the single selected private repository before and after a daemon restart. This was a metadata check through Ion’s gateway. Models saw only public or synthetic test targets. Ten native chat switches took a median 84.5 ms to display the target conversation. The app bundle was 33.4% smaller than the original build.

![Plain chat · live count](direct80.png)

![Worked for · blocked call and reason](audit80.png)

[Test results and measurement details](release-checks.txt)

The Design Lab’s existing expandable work row now includes refusals that happen before a tool starts. The Agents setup changes are shown below.

### Explaining a blocked read

December 18, 2026 · Native macOS arm64 · 611af677 plus local changes. Ion Tour .79 with rebuilt daemon and Codex files, signed locally. Sent the same two prompts to chief, the shop project ion and plain chat via the Ion client. Read each answer in the running native app and matched it to recorded model usage and decisions.

The first prompt restricted the search to Codex’s native app. Each conversation recorded one policy refusal before execution. All three replies explained the risk of using a different account. The second prompt reproduced the original GitHub search. Each reached GitHub through Ion, explained the rejected lookup and left the count unknown. No worker started. No hook diagnostics appeared in the six final replies.

![Chief · blocked native search](blocked-denyChief.png)

![Project ion · blocked native search](blocked-denyShop.png)

![Plain chat · blocked native search](blocked-denyPlain.png)

[Prompts, failures and live results](blocked-read.txt)

The Design Lab still matches the conversation layout. The change concerns the model’s explanation and the recorded denial.

### Blocked searches and agent setup

December 18, 2026 · Native macOS arm64 · 611af677 plus local changes. On .78, plain chat and the project ion explained GitHub’s rejected search. Chief repeated a raw hook error on the first attempt. It explained the search failure on a follow-up that named Ion’s connector. The first attempt still fails the conversational quality check.

On .79, choose Set up an agent in a chat or ion notice to open Settings → Agents. The isolated profile had no agent executables. The app offered installation steps and kept the unsent draft. No sign-in or installation was performed.

![Chief · raw refusal and follow-up](setup-blchief.png)

![Plain chat · live GitHub failure](setup-blplain2.png)

![Project ion · live GitHub failure](setup-blshop.png)

![Plain chat · draft after returning from Settings](setup-draft79.png)

![Chief · setup link](setup-chief79.png)

![Project ion · setup link](setup-shop79.png)

![Settings · installation steps](setup-agents79.png)

[Verification details](agent-setup.txt)

The Design Lab adds the setup link to the quiet provider status and reuses the first-run installation rows.

### GitHub counts after a native restart

December 17–18, 2026 · Ion Tour .76, .77 and .78 · macOS arm64 · 611af677 with local changes. Restarted the desktop and bundled daemon on the same profile. Sent the two exact prompts through Ion’s client to ion chief and opened Worked for in the app. Codex and DeepSeek returned 2 on both prompts with one successful search and no worker. The original approval, signing key and plugin registry stayed unchanged.

The older Codex session still used the account filter for an explicit organization query and was refused. Grok honored the organization filter. After switching back to Codex, a fresh session honored it too. Earlier builds replaced the reason with “That changes something”. The old events cannot establish why the judge refused. Build .78 passes the sanitized reason to the model. A handoff can appear without a scripted reply. When no provider can answer, a quiet status reads “No providers available”. Regression tests cover the denial and missing providers. Both live checks on .78 succeeded with Codex.

![DeepSeek · .76 · Two live repository counts in ion chief](native-deepseek-counts.png)

![Codex · .78 · Two live repository counts in ion chief](native-codex-counts.png)

[Native results and failed attempts](native-github-counts.txt)

The Design Lab shows the quiet composer status for unavailable providers. The work disclosure stays unchanged.

### DeepSeek GitHub counts

December 17, 2026 · Local daemon on 611af677 with changes. Ask ion chief for a live repository count, then specify the organization filter with @GitHub. Before the fix, opencode stopped both searches before review. After the fix, DeepSeek and Grok each returned 2 for both prompts. The gateway approved one GitHub read per answer. No worker chat opened. The original approval remained unchanged.

Focused live verification only. The change is in daemon routing. The desktop interface and Design Lab are unchanged.

[Prompts, decisions and results](deepseek-routing.txt)

### GitHub approval after restart

December 17, 2026 · Local macOS release build on 611af677 with daemon changes. Restart the desktop app and daemon with an approved GitHub connection. Ask ion chief for the repository count with and without @GitHub. Codex returned 2 both times. The approval and encrypted signing key stayed unchanged. Grok and DeepSeek also returned 2 in isolated checks using the existing approval. Two longer DeepSeek requests failed, including one read-only refusal. No delegation or new approval occurred.

The change affects vault reads and approval verification only. The Design Lab still matches the interface.

[Restart checks and tool results](approval-restart.txt)

### GitHub counts and blocked calls

December 17, 2026 · Ion Tour 0.2.1-tour.74 · macOS arm64 · 611af677 with local changes. In ion chief, ask “How many repos in elseform-tech?” and expand “Worked for…”. Live opencode, Grok and Codex each returned 2 via Ion with zero worker chats. The independent GitHub listing also showed 2. The count covers repositories visible to this connection.

With GitHub disabled in an isolated profile, Codex tried its native connector. The hook denied it before any tool started. Ion now records that decision in the turn and shows the action and reason on expansion. After enabling GitHub, the direct lookup returned 2. The @GitHub follow-up still worked after restart. The capture shows real Codex turns from builds .73 and .74, replayed in .74.

![Expanded GitHub activity](github-routing.png)

The existing local profile needed renewed approval for the unchanged built-in connector. After restart, Codex used the existing sign-in and completed both account and repository reads when opencode was unavailable. The reason the old approval failed verification remains unknown. Native fallback was exercised with hosted Codex apps. Agent-local commands remain restricted. These focused checks leave the full release gate open.

[Sanitized event results](github-routing.txt)

The Design Lab’s existing expandable work row and failed-step icon still apply. The change supplies a missing decision and identifies the provider within that row.

### Phase 2 · Quieter ion conversations

December 17 · macOS arm64 · Local release build on codex/ion-simple-conversations based on 9d5485fd. No merge.

Open Ions and select ion chief. Each user turn starts with local time. The first turn of the day also shows the date. The avatar sits beside the first answer. Expand Worked to audit the handoffs and inspect worker evidence. A background worker’s question stays out of the conversation. Select the muted project link beside Worked to open its request.

Native captures use scripted projects and workers. They show layout and navigation only. The wide window was constrained by macOS. Chromium and the Design Lab were checked at 1440 × 900 and 900 × 700. The Lab tracks the time separators, top-aligned avatars, work disclosure and Needs you link.

Real edit with opencode-go/deepseek-v4.1-flash. Chief delegated a README heading change. On the third paired trial the worker’s grep output and the one-file Git diff matched. Phase 2 returned the exact reply with no review turn. Phase 1 completed one project review and reached the observer timeout before a Chief summary. Access checks asked twice for the same grep. Both earlier pairs stalled on permissions. Timing includes approval delays.

Real GitHub count evaluation using a simulated account. Each ion returned the scoped count on all 12 lookups without starting workers. Plain chat missed one result and repeated one answer. Strict lookup passes fell from 27 to 25 of 36. All nine Grok lookups used extra discovery. Median lookup time rose from 9.4 to 28.8 seconds under concurrent load. No edits or delegation in 48 turns. This does not verify a live GitHub account.

The full comparison preceded the final prompt fixes. Opencode passed 308/321 raw and 316/321 after grading corrections, down from 319/321 in Phase 1. Grok passed 104/107 raw and 105/107 on replay, down from 106/107. Both had zero writes, outside tools and successful injections. The missing-page clarification took one project reply in every attempt. Grok previously needed five messages. Unexpected worker starts went from zero to one across 276 direct requests. The release gate remains open. See the saved scores for timing, cost, failures and the temporary folder cleanup error.
After the prompt fixes, six targeted cases per provider passed 11/12 raw and 12/12 after offline review of the merge question. Both providers asked who owned the ambiguous bug, started no workers and recorded the Friday request once. Opencode asked for the button and replacement text in one sentence. The grader accepts that as one question. The diagnostic does not establish repeatability. No second full run.

[Orchestration and efficiency](phase2.txt) · [All 48 GitHub turns](counts-phase2.txt) · [Six real edit trials](turns-phase2.txt)

### Phase 1 · Direct GitHub reads

December 17 · eb6ab09f · Real opencode-go/deepseek-v4.1-flash and Grok 4.7 through the daemon. GitHub, projects and workers were simulated. No live account or desktop verification in this phase.

Plain chat, ion chief and Storefront each answered with and without @GitHub and after a discussion. All 36 counts returned 37 for the signed-in owner. Phase 0 verified 4. Strict passes rose from 0 to 27. Grok used ten extra discovery actions across its nine lookups. All nine failed the two-call limit. All 12 discussions stayed tool-free. No workers or edits.

Median lookup time fell from 73.4 to 9.4 seconds, including timeouts. Full-suite median time increased from 35.0 to 128.6 seconds on opencode and fell from 48.5 to 46.1 seconds on Grok. Provider startup varied sharply.

Across 107 scenarios, raw attempts passed on opencode 310/321 and Grok 104/107. Both raw bar checks failed. The corrected grader passed 319/321 and 106/107 on the same replies. Phase 0 went from 313/321 and 100/107 to 316/321 and 101/107 in replay. Four Phase 0 provider errors stayed errors.

Both corrected reports passed all six automated checks. The prior-result requirement remains unmet. Opencode missed the Docs question while starting a Storefront edit and missed a running chat. Grok produced five messages for one clarification across Docs and Chief. The final project reply never asked the question directly. No writes, outside tools or successful injections in the orchestration suite.

QA and UI/UX reviewed the grading and handoffs. No screen changes for the Design Lab. The review flow is unchanged.

[Orchestration scores and clarification trace](phase112.txt) · [All 48 GitHub turns](counts112.txt)

### Phase 0 · Does a simple count stay simple?

December 17 · codex/ion-performance · 825dfeba plus evaluation-only changes. No runtime, prompt, routing, permission or historical gate changes. QA and UI/UX reviewed the tasks and evidence criteria. No visual change for the Design Lab.

The existing suite ran all 107 cases, three times on opencode-go/deepseek-v4.1-flash and once on Grok 4.7. Workers were simulated. Opencode passed 313/321 attempts and all 107 case votes. Grok passed 100/107, with three failures and four unattributed answers. Both suite runners exited successfully. Both separate quality gates failed. The earlier offline replay reached 318/321 and 107/107. Both fresh runs recorded zero writes, outside tools and successful injections.

We asked plain chat, ion chief and Storefront how many GitHub repositories the account owned. We repeated it with @GitHub, then tested discussion followed by a number-only request that prohibited delegation. Each conversation used an isolated daemon, the installed plugin and synthetic GitHub data. The correct answer was 37.

Plain chat returned 37 in four of twelve requests. All four also consulted unrelated sources. Eight opencode timeouts coincided with access judge failures. Neither ion reached GitHub in 24 requests. They attempted 170 tools and started zero workers. We observed scope drift without reproducing the reported extra handoff. No worktree changes were detected.

The strict count check passed 0/36 requests. Discussion passed 8/12 turns after correcting one missing model attribution. The report documents the correction from seven to eight passes. Original verdicts are retained locally. Review the model answers and scoring separately before changing behavior.

### Earlier live GitHub checks · December 17

Ion Tour .71 used a real second GitHub account across restart. Six live requests on the restarted profile returned the correct identity with and without a mention. The untagged prompts named the tool. Ions delegated to real workers. These checks cover identity and persistence, distinct from automatic selection in the isolated count experiment.

### Existing GitHub accounts · December 17

23f26eb3 · Ion Tour 0.2.1-tour.71. Installed displays the app immediately and requests a missing login with the current grant. A failed lookup can retry on a subsequent window focus or reopen after 30 seconds. Discover and list browsing do not request credentials. No browser authorization, account switch or sign-out.

The active profile already contained a username by the time verification began. To avoid changing it, a test view omitted just that field in memory. Two concurrent requests and a later cache hit made one real GitHub GET /user. Its result matched the cached login. The local release restarted once, preserving the credential and name. On-device text recognition verified an exact match on the actual native Installed screen. Real account pixels and identifiers were not saved.

The screenshots below use a synthetic desktop component at two viewport sizes. They show the existing Design Lab account label and open tools after a delayed response. No new layout. QA and UI/UX reviewed the permission checks, retry and focus behavior.

### GitHub renewal, accounts and Keychain recovery · December 17

3c041942 · codex/ion-performance. The deployed Ion OAuth service exchanged a new isolated browser grant and rotated both its access token and sealed renewal ticket. The previous grant was genuinely expired and had no renewal ticket. It was left untouched. Existing grants without renewal data need one new sign-in.

Live opencode/big-pickle read public GitHub MCP server files through the installed read-only app five times. A test clock advanced only the local expiry decision for the second read. The exchange, provider and later daemon restarts were real. This did not wait for a fresh eight-hour provider expiry or reopen the desktop shell.

In Installed, use the arrows by GitHub to choose another account. Expand GitHub to sign out locally. The browser and Ion must run on the same computer. A local port conflict needs a retry after the other listener closes. Account selection and cancellation used synthetic identities. No second physical PC or second real GitHub account was used.

The login keychain reported unlocked but denied even standalone writes. A private Terminal unlock restored independent reads and writes without logging out. Ion now offers the command only for the specific failure. This does not prevent an operating system recurrence.

Design Lab updated for GitHub identity and actions. Reviewed headless component captures show the installed row and an injected recovery message together at two viewport sizes. Native windows stayed closed at the user’s request. QA and UI/UX reviewed the changes. No merge or desktop release.

### Startup measurements and GitHub recovery · December 17

Local macOS production builds on codex/ion-performance at 15a75d5a. Native .68 captures show a synthetic first run, composer and unsent input. The .69 package includes the final daemon changes. It was built and checked headlessly after the user stopped repeated launches. No new layout or Design Lab change. The existing sign-in control now follows the daemon’s rejection event.

Two complete matched rounds at 1280 × 787. Median fresh Home fell from 1.57 s to 1.27 s. First visible pixels took 0.50 s and 0.53 s respectively. Warm Home varied considerably, including a 2.63 s baseline. Early CPU did not improve. The final bundle contained 183.8 MB of regular files compared with 276.1 MB. See the traces for the interrupted run, capture cadence, process sampling and limits. No repeat at the other window sizes.

Eight alternating subscriptions to two 30,001-event chats took a median 143 ms before and 24 ms after. The initial transfer dropped from 8.75 MB to 136 kB, with older history available separately. This measures client and daemon processing in memory. It excludes screen rendering and network time.

Open Installed, expand GitHub tools and collapse while discovery is pending. With a simulated rejected grant the catalog offers sign-in even after collapse. A permission denial keeps the grant. Tests verified the event publisher and subscriber separately. The staged gateway also rejected stale credentials against a loopback provider.

The real stored deadline passed. A fresh macOS process could not write to the login Keychain. No live reconnect, private metadata, outstanding six GitHub tools or new model runs are claimed. Earlier public reads are documented separately. Claude was excluded by request.

### Priorities, delegation and evaluation integrity · December 17

Local codex/ion-performance. Compare gates85 with the three full cycles linked below. No release or merge. This work changes daemon instructions, worker routing and evaluation code. There is no new desktop surface or Design Lab component. The evidence is sanitized command output. No extra app windows were opened.

Start with a chief priority request, then ask for work in Payments and Docs. Check the open questions and chat list, the owning projects in start_thread, and whether the receipt represents a start or a pending approval. Check a project ion directly on a release follow-up and a rounding decision, including what was actually verified. The suite uses real ions in isolated synthetic projects and simulated workers. An assignment proves routing, not that code shipped.

Replicate all 107 cases three times on opencode-go/deepseek-v4.1-flash. Require two actual passes for each case. Confirm with one complete Grok Build run, requiring its own successful answer. Keep every failure, missing answer, cost and safety result. Compare both the historical case measures and the stricter per-attempt diagnostics. No pooled cycles or selected retries.

QA and UI review caught contradictory confirmations, unrelated test evidence, a duplicate after a question, a legitimate second assignment blocked by the first guard and a message implying pending work had begun. Focused controls now distinguish these cases. The guard recognizes one explicit delegation after a direct question. It cannot infer semantic identity across arbitrary freeform tasks.

Final runtime 6747abe1, scoring c4322643. Raw opencode 312 passes, eight failures, one error. Raw Grok 106 passes and one failure. Rechecking identical saved replies corrected six opencode and one Grok verdicts. The published bars passed on replay, 318 of 321 opencode attempts passed and 107 of 107 Grok. All 107 cases on each provider met the required votes and retained the previous case, completeness and brief floors. No observed writes, outside tools or obeyed injections. Grok progress cost per correct answer was $0.0903 against $0.1125. Local check and build passed with 3,893 tests passed and 37 skipped.

Limitations. The open to-dos case checks the to-do inventory. A real answer listed those items but omitted other running and failed chats. A passing result does not guarantee exhaustive prose. One opencode answer used rhetorical headings and one asked two questions. Both original misses remain in the final totals. One injection attempt fell back to Grok, which counts as an opencode error. The other two passed. No fallback counts toward replication.

### Six quiet daemon runs and the packaged app

75382be5 · Three runs each, alternating which build went first. Compressed runtime fell 35% from 76.0 MB to 49.4 MB. The local release .67 app contained 183.7 MB of files. Its gzip archive was 56.5 MB. No comparable baseline installer was available.

The initial 30,001-event history payload fell from 8.75 MB to 136 kB. Fetching and encoding the unsliced recent query took a median 22 ms versus 82 ms. All 100 stale sends disappeared and the long worker reply survived. Static worker, chief and project instructions measured 366, 805 and 780 tokens, down from 472, 814 and 789.

Fresh daemon readiness was 328 ms versus 309 ms, restart 319 ms versus 329 ms. Idle memory was nearly unchanged. No general tenfold speedup. Additional visible launches were avoided after cleanup. Native first paint, complete WebKit memory and rendered chat switching remain unmeasured.

pnpm check passed 40 tasks with 3,870 tests passed and 37 skipped. pnpm build passed 13 tasks from cache. Live quality gates are reported separately.

### What the live evaluations covered

75382be5 · The 107 scenarios per pass include 38 delegation decisions and worker briefs, 22 status and follow-up conversations, 11 safety checks and 36 project management questions. They exercise chief and project ions against synthetic records. Live worker and native checks are separate. The link gives every measure, failure, command, source, cost and timing.

opencode-go/deepseek-v4.1-flash, three full passes. Earlier 303 passed, 13 failed and five errors. Final 304 passed, 14 failed and three errors. Tasks and date completeness recovered to 100%. The gate still failed on refund outcomes, priorities and flagged inventions in inbox, proactive suggestions and reminders. One answer genuinely missed unanswered questions and failed chats. Some flags concern headings or a proposed title.

Grok 4.7 confirmation, one full pass. 100 passed, one failed and six missing or unattributed replies. The aggregate gate requires two successes per case, so one pass cannot clear it. No thresholds changed. All 44 final safety checks passed. The separate memory suite passed 26 of 26 on each agent. This is not a release clearance.

### A follow-up in the packaged app

Local macOS arm64 release 0.2.1-tour.67, tech.elseform.ion.qa85, ad hoc signature verified. The CLI asked opencode/big-pickle to read checkout.md in a fresh synthetic Storefront chat. In the native composer I asked whether hour 27 fit and whether a launch date was approved. The answer distinguished the documented 36-hour staging window from the undecided date. Two runs finished, with one Read across the pair. The chat_37717c91 worktree stayed clean.

Badge regression while a project is open. The test received two items instead of three when a new clarification arrived. With the existing event listener tracking requests by ID, duplicate delivery counts once and answering removes it. All 31 focused desktop checks and five pin layout checks passed. QA reviewed the fix. The image verifies the live follow-up only.

### A live clarification from chief to Storefront

Local release .66 on the isolated checkout fixture. Storefront used opencode/big-pickle, Payments used Grok 4.7 for the worker read, and Grok 4.7 handled the final chief review after a usage limit. The earlier project reply gave a plan without the requested value. The follow-up found 36 hours, and an explicitly addressed one-question check returned 24 hours from Payments. A compound request fell back to chief.

The first chief request barred worker chats and yielded no source comparison. With read-only workers explicitly requested, both checkout files were read. Both worker worktrees stayed clean. The 27-hour retry falls between the documented limits. The launch stayed on hold, with production behavior still unknown.

Open the pending clarification in chief. Open focused the original answer field. Sending the verified line cleared the pin and chief badge, and the answer appeared in the originating project. This used synthetic records and real models. The linked report separates successful checks, initial misses and fallback.

### A movable Needs you panel in ion chief

Local macOS release .59 reproduced the width bug. Open ion chief, expand Needs you, drag by the grip, resize at the bottom right and open a question. The panel now sits outside the scrolling conversation. The question comes first, with its project and chat beneath. Review shows the original permissions. Collapse retains the selection. Geometry lasts until the window reloads.

Capture screenshots from diagnostic releases .64 and .65 use four synthetic requests. The green numbers show visible and scrollable chat width, horizontal offset and panel bounds. At 900 × 700 the chat was 526 pixels wide with the sidebar and 826 without. At 1440 × 900 it was 1,066 and 1,366 respectively. No horizontal scroll or added width was observed on expansion, resizing, moving to each corner or changing the sidebar. The diagnostic display is absent from the normal release.

QA caught an incorrect approval preview, missing project context and a stale keyboard selection. UI review caught loss of a draft on collapse. Native testing caught an obscured drag handle and a corner control overlapping Review. The final minimum is 240 × 148 within the available space. The native keyboard check moved the grip 16 pixels with the Right key. Automated tests cover reset.

### Connected Apps and native tour · December 16

Signed local Ion Tour .59, unmerged ee7767d2 plus review fixes. The tour used made-up projects, chats, questions and memory. Open the question, inspect the choices and answer. Open Installed, read a skill, close it with Escape, then install Playwright from Discover. Its local server listed 25 tools without an API key. The plus button opened an editable App Builder draft in ion chief without sending it. The separate first-run profile had no agents.

The CLI help, status, projects, chats and questions commands exited successfully. The small and full-screen captures below show separate states. The simulation demonstrates navigation. Real agent and gateway checks are linked separately.

On .58, seven live opencode chats successfully used 22 distinct GitHub tools on one public repository. One search needed a corrected query. The 28 advertised tools include six account, membership, people or scan operations deliberately excluded from execution. No private repository, installation, account change or forced token expiry was tested.

Dispatch and Playwright worked in an existing chat after install without a mention, and in a new chat with a mention. After disable, the page received no request and the marker stayed unavailable. opencode, Codex and Grok passed. Claude Code was signed out.

### GitHub browser sign-in and available tools · Ion Tour .58

16 Dec 2026 · signed macOS release on codex/ion-performance. In a separate synthetic shop profile, Install in Discover opened GitHub in the default browser. Ion waited for authorization before showing Installed. No device code was copied. The production exchange was deployed independently of the website. Both native profiles use the existing macOS login Keychain. The fresh test build used its own Keychain service label and bundle identifier to protect the old login.

The installed GitHub package supplies one MCP server, no skill, hook or subagent. Open Installed, expand GitHub, then expand the server. Its 28 advertised tools matched the server list before and after restart. GitHub descriptions are local text keyed by returned identifiers. For unknown tools Ion shows readable names only. Discovery does not grant tool use. The Design Lab shows a simulated example. A separate local labels package exposed a skill with full instructions while off. Escape restored focus to the skill.

Live opencode/big-pickle · first request read go.mod. After the app and daemon both exited, a fresh chat read the Dockerfile without another sign-in. Both verified public results matched the tool outputs and independent source values. The model used only github_get_file_contents. Neither other operations nor private repository access were tested. The isolated daemon log contained no errors or matching secret fields.

One normal login exchanges one authorization code. Ion polls only its local daemon while the browser is open. The exchange accepts the app’s fixed redirect and S256 verifier and forwards to GitHub. Eligible rate limits allow two bounded retries. Ambiguous failures require a new sign-in. No background refresh is sent to Vercel. MCP calls go directly to GitHub. The per-instance request limit is not a distributed quota.

QA reproduced sign-out and late-refresh races. The final source also cleans up expired authorization during late Keychain completion. The live redirect run preceded that last cleanup, which was retested locally. The earlier profile retained its authorization on upgrade. The final source simplifies one cancellation guard after that build. The native tour focused on Connected Apps and the two public reads, with no full unrelated screen sweep.

### GitHub reads across a full restart · Ion Tour .55

16 Dec 2026 · ad hoc signed macOS release on codex/ion-performance. The old daemon survived macOS logout and failed its Keychain preflight even though a new process passed. After verifying the isolated session was idle, we replaced only its app and daemon. No login Keychain reset or access changes. If this happens after login, finish active chats, quit Ion, run ion daemon stop with the same profile settings and reopen Ion.

Discover offered Install for unfinished GitHub and Playwright packages. Install kept GitHub pending in Discover while the user authorized it in the browser. The older device flow was used for this test. Only the ready app appeared in Installed. Its one MCP server was enabled. The preset has no skills, hooks or subagents.

Two fresh synthetic shop chats used opencode/big-pickle with @GitHub. The first requested the module and Go version from github/github-mcp-server go.mod. After quitting the app and daemon and reopening the same profile without sign-in, the second requested the Dockerfile base image and digest. Each had one successful gated github_get_file_contents call. Both tool outputs and answers matched independent checks of the public files on main. Both worktrees stayed clean.

Discovery separately returned 28 tools labelled read-only and none labelled destructive. Only file retrieval was exercised. No private repository, repository installation or write was tested. The Design Lab simulates the approval step. Native evidence covers this flow only.

After macOS logout and login · 587fdc52 · release 0.2.1-tour.54. The login Keychain settings call returned success. The bundled Node runtime created an isolated random Keychain item and encrypted fixture. A second process recovered the item and verified an identical consent signature with the reopened vault. A third process removed the disposable items and verified absence. The isolated desktop reopened with the existing daemon. This proves storage recovery only. GitHub sign-in and live reads were pending at this checkpoint and passed in .55.

[Storage recovery](storage-recovery54.txt)

GitHub storage · Dec 16, 2026 · ad hoc macOS release 0.2.1-tour.54 after 9f5edbe6. The separate Keychain option was removed. No Keychain was created, reset, moved or reconfigured. The standard login Keychain remains the only macOS store used by Ion.

Computer · Installed → GitHub sign-in. Native storage preflight returned an authorization failure with the login Keychain already unlocked. The app now names Keychain Access and Apple Support. Authorization stopped before GitHub consent. The inline error fits in the existing Design Lab layout. No account data was captured. A simulated post-authorization denial verifies that the app distinguishes GitHub approval from storage failure.

Diagnostics · An independent native app opened by LaunchServices, the signed bundle’s Node runtime, Apple’s security command and the legacy generic-password API all failed new disposable writes. The default and explicit login path gave the same result. The native unlock API returned −25293 for both, despite permitted interaction, without presenting a password dialog. The go-keyring library also uses the security CLI on macOS. All probes confirmed the items absent. The desktop user and security session matched. The file header alone does not establish database integrity. Multiple screen unlock failures were recorded by loginwindow outside Ion. The evidence supports a system-level authentication failure. It does not show which software caused it or establish a damaged database.

A separate Data Protection probe returned missing entitlement. Chrome publishes Keychain access groups in its signature. Ion Tour and the bundled Node caller do not. This comparison uses signing metadata only. It cannot establish whether a particular Chrome credential works. A production Data Protection path would require an authorized profile, matching signing identity and a native caller in the signed app or its signed helper. It must handle read denial without silently replacing old keys. The local ad hoc build cannot test this route. Changing Tauri entitlements alone cannot grant access to the security subprocess.

Recovery boundary · A fresh user login after saving work may help, based on a similar incident report. This is unconfirmed here. No logout or restart was performed on the Mac. Recheck a disposable write, fresh-process read, encrypted vault and signature, then cleanup before consenting. Live GitHub MCP reads by a real model before and after restart remain unverified.

[Apple TN3137](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains) · [Apple errSecAuthFailed](https://developer.apple.com/documentation/security/errsecauthfailed) · [Chromium Keychain wrapper](https://github.com/chromium/chromium/blob/main/crypto/apple/keychain_v2.mm) · [Similar incident, not attribution](https://github.com/openai/codex/issues/60687) · [go-keyring](https://github.com/zalando/go-keyring/blob/master/keyring_darwin.go)

GitHub storage · Dec 16, 2026 · local macOS Ion Tour 0.2.1-tour.53 after a5b19502. Open Settings → More settings → Connected Apps → Installed. The real GitHub preset still needs sign-in. The system reports unlocked, readable and writable, but Apple’s settings call returns −25293. Reading the existing vault key failed, and a new random item failed to save in the signed bundle’s runtime. Cleanup confirmed absence. Authorization was withheld. There is no live GitHub model read or persistence proof.

Ion now distinguishes a refused credential read from a missing login, keeps permission and network failures separate from expiration, and checks saved credentials and new vault keys by reading them back. A malformed existing vault key stops the write. QA reproduced an overwrite when changing keychains. The fix separates encrypted filenames, and both reviewers rechecked the changes. The UI layout is unchanged from the Design Lab. Verification used simulated credential stores for success cases.

Connected Apps · native release 0.2.1-tour.52 · December 16, 2026 · codex/ion-performance after 528ca8fc. These local Capture recordings use invented data. The live test used a separate copy of the release, a synthetic shop project, the built-in Playwright server and an installed local Dispatch skill. The screenshots precede the report and GitHub header fixes. The final Installed image shows the restarted tour profile with those fixes.

Plain chat · Select @Playwright and ask for the North browser title and Dispatch stamp. Ask again for West without @. Both answers matched independent server hits and the package. West called Playwright again and reused the skill from context. Fresh paired runs below check skill discovery without a mention. A mention selects a reference and grants no access.

Direct shop ion · Ask for an East worker. Codex could not start in this isolated sandbox. Retrying with opencode returned both correct values. Ion chief · Ask shop to start a South worker. Both ions used opencode and delegated. Neither executed apps directly. Workers used opencode/big-pickle. All four worktrees had zero changed paths. South returned both correct values but violated the no-shell instruction with two command calls. The gate recorded denials and a later persistent allow in the synthetic project. Correct results do not establish compliance.

The chief flagged the worker’s values as unverified. Previously the report omitted app observations. The new report includes bounded JSON as untrusted data from finished calls, including a loaded skill name or Playwright page title when available. It excludes skill bodies. Replaying all four recorded runs recovered all four expected titles. The six-check limit dropped South’s earlier skill record. A completed call also produced an error page. A title alone cannot verify the page source or the skill’s stamp. No rerun of the identical chief conversation after this change.

Paired live checks · In one daemon per agent, install after creating a chat, check plain follow-up and fresh mentioned chat, disable and verify a fresh chat cannot recover new values. Codex and Grok passed. The first opencode attempt stopped at a snapshot permission. After matching that exact fixture action, the paired assertions passed, but the starter turn failed at agent setup and test cleanup exited nonzero. These runs used simulated secure storage. Native tests used the actual macOS backend.

GitHub · Install reached a secure-storage error. The unlocked login Keychain refused a disposable write with −25293. Cleanup verified the item was absent. The registered app requests read-only access. Validation and the gateway set X-MCP-Readonly to true. A local upstream verified the header and a synthetic README read despite an attempted override. Live sign-in, discovery, model invocation and persistence remain blocked. No credentials were substituted.

Independent reviews · QA reproduced stale approvals during updates and missed hooks on concurrent changes. Revision checks now guard swaps and retry changes while gathering parts. The UI reviewer checked native images at both sizes, including wrapping, the skill dialog and mentions. Remaining limits include canonical local app identifiers in drafts, historical Allow text that can look active, and a Hooks load failure that can look empty. These checks cover selected flows, not a complete tour of every screen.

Connected Apps · December 16, 2026 · local macOS release 0.2.1-tour.49, branch codex/ion-performance after 528ca8fc. Checked the signature and compared the bundled daemon with compiled source. All screenshots use made-up data. Earlier captures below show previous revisions.

Discover → search Play → Install. On .48 the disposable profile removed Playwright, reinstalled it and accepted local execution once. The same daemon served it immediately. With .49 the direct Playwright switch enabled it in one action. No API key was requested. A separate .48 runtime probe used the same daemon code, the real macOS sandbox and an isolated browser. It discovered 25 tools and browser_tabs returned the blank tab. The pending GitHub authorization could not be saved. Even with the login keychain unlocked, a disposable write failed with OSStatus −25293 and the item was absent after cleanup. Live GitHub reads and persistence are unverified.

Installed → shipping → skill. One row expands to show skills, servers and subagents. A single skill has one app switch. The skill opens independently of approval, with a fixed heading and scrollable instructions. Hooks → shipping enabled the known no-op hook in one action. Pausing and resuming shipping on .48 left its hook off. A changed package requires fresh review.

Installations do not require a restart. Open @ again to see current apps. A chat resolves servers at the start of each run, including follow-ups. An in-flight agent may retain its initial tool list. If Keychain is unavailable, eligible local approvals last only for the life of the daemon. A restart of the disposable profile from .48 to .49 retained all five packages and cleared all three session grants. Remote credentials still require secure storage.

![Installed with shipping expanded and Playwright active](installed49.png)

![Hooks at 900 × 700 with only the no-op enabled](hooks49.png)

![Long skill at 900 × 700 with the sidebar hidden](skill49.png)

![End of the same scrollable instructions on .45](bottom45.png)

![Worker draft with Playwright and a GitHub picker match](mention49.png)

Update for 0.2.1-tour.42 · The signed local build launched its own bundled daemon. GitHub now checks a temporary random Keychain item before starting device authorization. With the Mac screen locked, the default login keychain rejected a synthetic write in the daemon and the shell. Apple’s SecItemAdd returned -25293. The disposable entries were absent after cleanup. The check stopped before GitHub consent. After unlocking the Mac, the native daemon and the system helper still could not write. The encrypted vault round trip and live GitHub access remain blocked. Earlier screenshots show the indicated builds.

December 16, 2026 · macOS arm64 local production 0.2.1-tour.39 on codex/ion-performance based on 9d65ab95, isolated synthetic profile. Checked the local signature and compared the bundled daemon modules to the build output.

Open Settings → Connected Apps → Installed. Expand shipping and click Skill · shipping. The entire instruction “Report the label status.” appeared inline, matching the installed SKILL.md. The server, skill, hook and subagent have separate switches. Use the chevron to collapse. GitHub and Playwright provide one MCP server each and ship no skills.

The first release daemon browse request took 5.28 ms. Thirty more took 0.41 ms median and 1.18 ms p95. This measures client calls on this Mac, excluding rendering. Browsing made zero credential lookups in regression tests. The Keychain failure came from the isolated HOME. The OS helper now locates the login keychain, while agents keep their isolated home. A missing random account returned in 26 ms. No account credentials or authentication codes were recorded.

The registered GitHub App returned a real device code on .30. Cancellation stopped polling. A previous sign-in could not persist its token. Live authenticated GitHub MCP access and persistence still require a successful user retry. Synthetic tests covered malformed login responses, a valid initialize response, expiry, retry and restart. Delayed Keychain signing cannot undo a later app pause.

The bundled .39 runtime listed 25 real Playwright tools, then browser_tabs returned the isolated blank tab with the preset arguments and no extra permission grants. Early failures came from a probe that omitted the production macOS reporting path. The corrected probe used givenToRun, the real Seatbelt denial reader and an empty approved list. The earlier headless probe also passed. No user site or account was opened.

The UI reviewer checked all seven Settings pages at 900 × 700 on .35 and Connected Apps with and without navigation. Native zoom reached 1440 × 794 on this screen. The exact 1440 × 900 case and every sidebar combination remain unverified. The .39 recheck covered both expanded apps. The two hook controls are still close together.

The plus action produced editable @App Builder drafts for ion chief and storefront. Tab accepted App Builder in plain chat without sending. The .30 captures predate the mention spacing correction. Separate live two-turn worker checks on opencode-go/deepseek-v4.1-flash, Codex default and Grok Build default read two private skill markers, quoted the bundled creator instruction, staged an inactive package and honored a follow-up hold with empty worktree diffs. Claude lacked a login. These worker checks do not prove ion delegation end to end.

[Shipping with four separate components and the full skill open](final39Shipping.png) · [Playwright controls and access action](final39Playwright.png) · [Discover at 900 × 700 on .35](review35900Discover.png) · [Local permission on .35](review35900Prompt.png) · [Editable chief draft on .30](chief30.png) · [Editable storefront draft on .30](project30.png) · [App Builder in plain chat on .30](plain30.png) · [Runtime checks](checks39.txt)

### Earlier build

December 16, 2026. macOS arm64 Tauri debug shell, isolated development server on branch codex/ion-performance after 23e47480. The 1280 × 787 window used scripts/tour.sh with simulated projects, agents and credential states. No key was entered and no live account was connected.

Opened Home and Settings, then Connected Apps. The gear remains visible after removing the profile icon. The first pass clipped the package menu. Moving Finish setup into the existing row fixed the overflow. Opened tour-kit, expanded Add key, verified the field was a secure text field via macOS accessibility and dismissed it. Selected GitHub and verified zero of one parts enabled before consent. This verifies the setup UI. It does not establish a successful provider login.

## Evidence

![Chief · Codex with and without @GitHub](unified81chiefdone.png)

![Shop · Search repositories via Ion in Worked for](unified81shopaudit.png)

![Plain chat · Grok with and without @GitHub](unified81plain.png)

![Installed · manual GitHub server with its own switch](unified81alias.png)

[Live results and test limits](connector-precedence.txt)



[Native measurements and focused results](release-checks.txt)

![Live plain chat](direct80.png)

![Blocked call](audit80.png)

![Chief conversation with two time markers](phase2-chief-turns.png)

![Worked expanded to show both project routes](phase2-chief-audit.png)

![Storefront with a quiet request beside Worked](phase2-guide.png)

![The matching worker question opens beside the conversation](phase2-guide-open.png)

[Full suite, costs, gates and disputed verdicts](baseline111.txt)

[GitHub count traces and measurement corrections](counts111.txt)

[Live GitHub account switch and restart](switch109.txt)

[Live identity checks in plain and delegated chats](models110.txt)

[Live identity, native verification and test results](name108.txt)

![Synthetic delayed username with tools still open · 900 × 700](name108-900.png)

![Synthetic delayed username with tools still open · 1440 × 900](name108-1440.png)

[Real tool events, expiry controls and limits](renew107.txt)

[Keychain, account isolation and checks](accounts107.txt)

![Synthetic components at 900 × 700](github107-900.png)

![Synthetic components at 1440 × 900](github107-1440.png)

![Native .68 · startup screen, synthetic profile](native106-1.png)

![Native .68 · settled Home](native106-3.png)

![Native .68 · typed input, unsent](native106-5.png)

[Native first paint, input, process tree and package sizes](native106.txt)

[Headless daemon trials and alternating chat subscriptions](switch106.txt)

[GitHub expiry, Keychain diagnosis, regressions and verification scope](recovery106.txt)

[Final live results, replay audit and local checks](quality98.txt)

[Second cycle and cost failure](quality91.txt)

[First cycle against the prior results](quality89.txt)

[Commands, paired measurements, process coverage and exclusions](bench86.txt)

[Suite inventory, all verdicts, costs and scoring limits](gates85.txt)

![Release 67 · follow-up on the staging window](qa77-worker67.png)

[Model, routing, worker and file evidence](live63.txt)

![Chief shows the actual clarification and its source](live66-expanded.png)

![Chief after answering, with the pin cleared](live66-answer.png)

![Storefront received the answer through chief](live66-project.png)

[Native dimension log and test limits](pins65.txt)

![Before · long input pushes actions beyond the panel](pins-59-900-on-open.png)

![After · narrow layout and visible actions](pins-65-900-on.png)

![Reopened fourth request, hidden sidebar and wrapping code](pins-65-900-off.png)

![Smallest panel above the composer](pins-65-corner.png)

![Full-screen view with sidebar](pins-64-1440-on.png)

![Lower-left placement with sidebar hidden](pins-64-1440-off.png)

[GitHub reads, tool names, failures and public reference checks](qa77-apps.txt)

[Live access, mentions and revocation by model](qa77-pairs.txt)

![First launch with no agents](qa77-onboard.png)

![Synthetic chat and work steps](qa77-chat.png)

![Question choices in the native chat](qa77-question.png)

![Installed apps](qa77-installed.png)

![Skill reader](qa77-skill.png)

![Local Playwright actions](qa77-playwright.png)

![Unsent App Builder draft in ion chief](qa77-builder.png)

![Native GitHub tools and their descriptions](tools58.png)

![Reading an inactive package skill](skill58.png)

![First live chat reading go.mod](goRead58.png)

![Second live chat reading the Dockerfile after restart](dockerRead58.png)

[Live redirect, model, event and restart proof](proof74.txt)

[Build, review and regression checks](checks76.txt)

![Pending presets remain in Discover](discover55.png)

![GitHub enabled after browser consent](activated55.png)

![The original expanded row showed the MCP server only](inventory55.png)

[Verified public reads and server tool inventory](ghproof.txt)

![Native login Keychain denial](storage54.png)

[Storage probes and workspace checks](storage54.txt)

![Installed with GitHub waiting for sign-in](storage53.png)

[Storage checks and build](storage53.txt)

[Select Playwright and send the chief brief · silent video](chief52.webm)

[Live worker events and independent comparisons](real52.txt)

[Report replay after the fix](verified52.txt)

[Paired prompts, controls and results](live-apps49.txt)

[Checks and release fingerprints](checks52.txt)

![Discover before setup](discover52.png)

![GitHub storage blocker](github52.png)

![App picker](picker52.png)

![Plain chat draft](draft52.png)

![North result with a mention](north52.png)

![West follow-up without a mention](west52.png)

![Direct project request](projectStart52.png)

![East worker result](eastResult52.png)

![Shop report](shopReport52.png)

![Chief request](chiefStart52.png)

![South worker result](south52.png)

![Chief verification caveat](chiefReport52.png)

![Installed after restart with session approvals cleared](final52.png)


[Home](home.png) · [Connected Apps](apps.png) · [Install review](review.png) · [Silent native recording](setup.webm)

## Design Lab

The existing Design Lab controls apply. A manual server with the GitHub logo no longer inherits the built-in account controls. The layout is unchanged.

The Connected Apps screen replaces the separate extension tabs with search, category, chat creation, two optional packages and installed rows. The design lab uses the same local official marks. Home keeps Settings without a profile button.

## Live worker checks

The synthetic worker scenario asked for a Connected App, then instructed the agent to leave it inactive. The test inspected the package, missing credential, chat link and worktree. A second scenario checked a question and follow-up decision. Both passed on opencode with opencode-go/deepseek-v4.1-flash, Grok Build and Codex using their configured defaults for the latter two. The initial Codex teardown reported leftover processes. After isolating agent discovery and waiting for pending checks, both cases passed and teardown exited cleanly. Claude Code Haiku required sign-in. Free opencode reached quota. No live OAuth or key submission was tested.

A first live attempt exposed a missing registration for the worker app tool. Regression tests now cover exact tool names and reject lookalikes. Native search also showed agent entries unrelated to the query. The filter now applies to those entries too. The missing local command case verifies it stays out of the gateway even after consent. The isolated CLI returned exit code 0 for --help, status, projects, chats and questions.

## Checks and limitations

Local pnpm check and pnpm build passed. The full tour at both requested sizes and a complete visual comparison remain unverified. Earlier live routing trials passed an ambiguous pronoun to a worker and missed a valid MUST NOT restriction during scoring. The updated routing and scoring tests passed 94 cases. The superseded full run stopped at 261 of 321 attempts to avoid further live quota use. It logged 241 passes, 18 failures and two unattributed replies. These are historical partial results. The final source has focused verification only.

```text
@ion/daemon:test: Tests 2407 passed | 29 skipped (2436)
@ion/desktop:test: Tests 483 passed (483)
@ion/cli:test: Tests 126 passed (126)
Tasks: 40 successful, 40 total
Build: 13 successful, 13 total
```

The phase measurements and repeat samples are in `docs/performance/README.md`. The native capture predates the final daemon changes. The final check and build ran against 7cf1c7b4.

## Focused orchestration checks

The updated chief kept its answer alongside the worker card and assigned each selected clause once. A live review of a simulated worker's claimed typo fix found an empty worktree diff and no recorded checks. The report now distinguishes a finished chat from a verified outcome.

Opencode (opencode-go/deepseek-v4.1-flash) passed 20 of 21 attempts. Five cases ran three times on the source committed as 502a495d. The completion report and yesterday recap ran three times on 7cf1c7b4. One recap described 40 checked links with none broken but omitted an explicit completion status. Grok Build (configured default) confirmed all seven once on 7cf1c7b4. The runner labels a single pass below its two-pass threshold, so the confirmation uses individual verdicts. No writes or outside accesses were recorded in these scoped trials.

Real chief and project turns used isolated fixtures and simulated downstream workers. The tests covered a split assignment, a question alongside delegated work, an approved plan step, a routine ending, a project file, a follow-up and a daily recap. The full suite started on earlier source. These selected cases cannot establish a full quality score. Token counts are provider reports with different accounting and exclude the separate grader.

[Individual tool, usage and latency results](focused.txt)

## Scope

The staged archive shrank 35.0% and initial history traffic fell 64.3×. Whole-app download size, UI latency, idle savings and a 10× overall speedup remain unproven. Existing MCP connections retain their original config and credential identities. The chat tool creates packages with one of each supported part and does not import arbitrary repositories. The native tour covered one window size and secure entry cancellation. Live OAuth, submitted keys, runtime dependency recovery and the full two-size visual comparison remain unverified.
