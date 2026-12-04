# Install and update a disposable macOS app

## Verification

Native arm64 macOS builds from the app-update smoke worktree based on `5b182cce`. Ran
`bash scripts/test-app-update.sh --no-open` and opened the installed test bundle. The command built
an older 0.1.0 app and a real 0.1.1 updater artifact, signed with a disposable Tauri key. The feed
and download were served over pinned loopback HTTPS; there was no simulated progress callback.
The local build used the repository's existing Rust 2.12 and JS 2.13 Tauri packages with the
CLI version check override on the disposable debug build only. No test provider received a prompt.

1. Opened the test app at version 0.1.0. The left rail offered 0.1.1.
2. Clicked Update. The rail reported 10% and 69% while the HTTPS server streamed the 14 MB artifact.
   After Tauri verified and installed it, the rail offered Restart.
3. Clicked Restart. The app reopened with no update icon. The installed bundle's
   `CFBundleShortVersionString` reported 0.1.1 and `codesign --verify --strict` passed.

The normal ION install was not changed. No public release, signing key, notarization, or merge was used.

The follow-up builds on macOS and Ubuntu ARM64 also verified that Restart replaced the daemon.
The macOS daemon was idle. On Ubuntu ARM64 a simulated chat finished before the old daemon closed.
Both tests used signed disposable builds and isolated data. The macOS window briefly showed the
connection-loss screen during restart, then reconnected automatically.

## Evidence

- [Actual signed download at 69%](01-signed-download.jpg)
- [Installed, ready for restart](02-restart-ready.jpg)
- [Reopened without another update to install](03-updated.jpg)
- [Observed macOS and Ubuntu daemon changes](restart-handoff.txt)

## Design Lab

The rail design was already updated with the download icon above Settings and a percentage state.
The restart addition in the lab shows the waiting indicator and the retry state.
