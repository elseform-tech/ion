# Linux tour sandbox

## Verification

The Linux cloud checkout used bubblewrap 0.12.0 and Git 2.56.1, with source based on `f5bfb60`. The two regression
fixtures first reproduced the rejected file mount and the checkout lost inside a temporary mount. With the fixes,
the real Linux sandbox hid both tested originals and created a usable worktree on the host.

The repository tour used the fake agent and a disposable keychain fixture because the cloud image has no Secret
Service client. The daemon, Git, bubblewrap, and desktop web UI were real. The tour includes synthetic projects,
chats, skills and plugins only. It created 21 worktree directories on the host. Opened Settings → Tools → Plugins
in Chromium and confirmed both synthetic plugins appeared at both window sizes. The final source recheck for the
worktree parent was covered by the focused build and regression suite after the tour. Follow-up regression
checks covered a failed Git add and retry, preservation of a pre-existing directory on failure, and creation of a
usable MCP file when Linux starts with projects inside the config directory. Removing that file while the daemon
is running was outside this startup check.

After the full check exposed a second worktree mount issue, the focused archive checks passed with real bubblewrap.
They covered archiving and project removal, leaving the sibling worktree intact, retrying an empty orphan root, and
preserving a populated orphan. The local MCP test also passed with the launcher and shutdown checked from the host
process group, where the daemon records them.

## Evidence

- [Verification commands and output](verification.txt)
- [1440 × 900 · Installed tour plugins](installed-plugins-1440.png)
- [900 × 700 · Installed tour plugins](installed-plugins-900.png)

## Design Lab

The fix changes sandbox and worktree setup. The product layout and interactions follow the existing Design Lab.
