# Desktop distribution

ION's desktop package brings a target-specific Node 24 runtime, the daemon, its native SQLite
module, and the ION CLI. The app resolves them from Tauri's installed resources. It uses its own
runtime, preserves ION's existing data paths, and does not kill a running daemon to replace it.
Agent programs and their accounts are still the user's; the optional Claude executable is not bundled.
The preview uses a separate app identifier and data space. The static ion chief icon starts from
`apps/desktop/assets/ion-chief.svg`; regenerate Tauri's platform icons from that file.

## Build and test a preview

On a native macOS or Linux build host with the project's build tools installed, run:

```sh
bash scripts/package-desktop.sh 0.1.0 /tmp/ion-desktop-preview
```

Use a new output directory. macOS produces an ad-hoc-signed app and DMG; on hosts where disk-image
creation is unavailable, `ION_DESKTOP_APP_ONLY=1` produces the app and a ZIP. Linux targets
AppImage and Debian packages. These are previews without a production update key. The manual
**Desktop package preview** GitHub workflow builds the Apple Silicon and Linux x64 artifacts and
checksums without creating a release. Running the workflow requires the branch to be available
to GitHub. Preview branch builds use the isolated debug-only override for the pre-existing Tauri
minor-version mismatch; signed builds do not.

For installation acceptance, test the actual downloaded file on a clean machine. Verify the app
can open its database and reach its first-run screen without a development Node install. Check the
missing-Git and no-agent paths, then sign into a supported agent, open a real Git project, and
finish a chat. On Linux, validate both the AppImage and the Debian package on the oldest supported
distro and check the launcher icon and sandbox. The Debian install leaves updates to the package manager.

## Gates before public distribution

- Align the Rust and JS Tauri versions, settle supported platform minimums, and run fresh-install and
  upgrade checks on clean machines. Verify how an update hands off from a daemon that is already
  running: this build intentionally does not stop someone’s work to replace that daemon.
- Use an Apple Developer ID Application certificate, sign the app and bundled code, and notarize the
  downloaded Mac package. Keep Apple credentials and the separate updater signing key in a release
  secret store. Use a standard release build, not the debug preview override.
- Build signed updater assets matching the exact version, and provide `latest.json` for the
  supported platforms and architectures. GitHub excludes prereleases and drafts from
  `releases/latest`; a real beta channel needs a distinct manifest endpoint. The current public
  update URL is the stable GitHub Releases URL.
- Stage the assets and checksums as a draft. Test an upgrade from the installed public-style package.
  Publish only after review. A Homebrew cask can point to the same DMG later.

References: [Tauri resources](https://v2.tauri.app/develop/resources/),
[macOS signing](https://v2.tauri.app/distribute/sign/macos/),
[Linux AppImage](https://v2.tauri.app/distribute/appimage/),
[Updater](https://v2.tauri.app/plugin/updater/).
