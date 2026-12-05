# Plan 25 · Quota and approval checks

## Verification

The acceptance tests use the daemon's WebSocket API, an isolated ion home, synthetic Git projects, and scripted agents. The approval check closes and reopens the daemon against the same SQLite file. The focused run passed 34 tests on Linux with bubblewrap active, from `f5bfb60` with the quota change and the Linux sandbox and worktree fixes applied. [Test output](checks.txt)

- Set Codex first and supply its simulated weekly reading from 31 minutes ago. Automatic chooses Fake, whose reading is fresh, and says Codex has no recent usage info.
- Refresh both simulated account readings. Fake's usage rises from 76% to 100%, a change of 24 percentage points. With Fake first, Automatic chooses Codex and explains that Fake hit its limit. The `usage.list` response exposes the readings and reported reset to Settings.
- In Auto, approve an edit to the synthetic project's `.gitattributes` with **Always allow in storefront**. After restart, the same edit runs in a new chat for that project. Changing the edit content, or asking for the same edit in another project, raises a question again. Denying either request leaves an empty diff.

Run the check after building the daemon.

```sh
pnpm exec turbo run build --filter=@ion/daemon...
pnpm exec vitest run apps/daemon/src/api/quota-acceptance.test.ts
```

The account readings and judge behavior are simulated. A separate unsigned opencode DeepSeek Free check reached the provider and reported an exhausted free limit. A controlled authenticated provider quota measurement and a native macOS walkthrough remain open.

## Design Lab

The current Design Lab covers the Settings and question card designs exercised by these checks.
