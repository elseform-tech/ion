# Connected Apps and chat performance

## Verification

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
