# First-install command and signed update smoke test

- Add a macOS command that builds two versions, installs the older one into a temporary directory, and starts an HTTPS release feed bound to loopback.
- Pin a disposable certificate and update key in the debug-only test builds. Keep the release build on its existing GitHub endpoint and leave the user's normal app and data untouched.
- Verify that the native rail downloads, verifies, installs, and restarts the test app at the newer version. Record command use and evidence without publishing a release.
