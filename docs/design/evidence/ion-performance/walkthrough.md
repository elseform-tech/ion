# Connected Apps and chat performance

## Verification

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
