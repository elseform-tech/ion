# First-install command and signed update smoke test

Run `bash scripts/test-app-update.sh` on macOS or Linux. The smoke test clicks Update and Restart in the
disposable app and exits successfully only after the signed update is installed and new app and
engine processes are running. A timeout exits with an error. The printed test directory holds the
app, feed, and build logs. On Linux, install the AppImage build dependencies plus `xvfb` and
`xauth` for the automatic test. The Linux smoke test checks the installed AppImage and the
relaunched engine’s SQLite database.

Use `bash scripts/test-app-update.sh --no-open` to prepare an isolated app for manual testing.
Leave the command running while you open the test app and click through the update.

- Add a macOS command that builds two versions, installs the older one into a temporary directory, and starts an HTTPS release feed bound to loopback.
- Pin a disposable certificate and update key in the debug-only test builds. Keep the release build on its existing GitHub endpoint and leave the user's normal app and data untouched.
- Verify that the native rail downloads, verifies, installs, and restarts the test app at the newer version. Record command use and evidence without publishing a release.
