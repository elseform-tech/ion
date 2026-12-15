# Desktop distribution

ION's desktop package brings a target-specific Node 24 runtime, the daemon, its native SQLite
module, and the ION CLI. The app resolves them from Tauri's installed resources. It uses its own
runtime, preserves ION's existing data paths, and does not kill a running daemon to replace it.
Agent programs and their accounts are still the user's; the optional Claude executable is not bundled.
The static ion chief icon starts from `apps/desktop/assets/ion-chief.svg`. Regenerate Tauri's
platform icons from that file when the app icon changes.

## Build and release ion

On a native macOS or Linux build host with the project's build tools installed, run:

```sh
bash scripts/package-desktop.sh 0.2.0 /tmp/ion-desktop
```

Use a new output directory. The macOS DMG contains **ion**, the Applications shortcut, and
first-launch help in Finder and **Open Ion on macOS.rtf**. The build mounts and checks the
image before writing its checksum. `ION_DESKTOP_APP_ONLY=1` produces an app and ZIP. Linux
targets AppImage and Debian packages.

Use `--updates` with `ION_UPDATER_PUBLIC_KEY` to embed the public key and build the macOS update
archive or Linux AppImage. A trusted local build can also set `TAURI_SIGNING_PRIVATE_KEY` to have
Tauri sign during the build. macOS uses ad hoc signing by default. Use `--signed` with Developer ID
and Apple notarization credentials to build a signed and notarized Mac app. The updater uses a
separate key.

Run **Desktop packages** in GitHub Actions for Apple Silicon and Linux x64 artifacts. Select an
existing `v<version>` tag and enable the release build option to embed the updater public key. The
macOS and Linux jobs run the isolated signed-update smoke test before uploading installers.
Regular CI runs the same test on both platforms. It uses a disposable key and checks that Restart
relaunches the test app and its daemon. Linux verifies the installed AppImage against the signed
payload and checks its SQLite database. Once both packaging jobs pass, download the artifacts
and verify their commit and checksums. On the trusted release host, sign the downloaded macOS
`*.app.tar.gz` and Linux `*.AppImage` separately with
`tauri signer sign --app-version <version> <absolute-file-path>` and the local updater private key.
Keep the updater private key and password off the build runners. Run
`python3 scripts/stage-desktop-release.py <artifacts-directory> <new-release-directory> <version> elseform-tech/ion`
to collect the installers, signed updater files, `latest.json`, and checksums for the release draft.

Publishing a stable release makes its manifest available at the updater's GitHub Releases URL.
The app checks at launch and every 30 minutes, and users choose when to install and restart.
Install a newer Debian package with your package manager.

Ion Preview 0.1.1 uses a separate data folder and has no updater key. Install ion separately
to start using the production data folder and its update channel.

For installation acceptance, test the actual downloaded file on a clean machine. Verify the app
can open its database and reach its first-run screen without a development Node install. Check the
missing-Git and no-agent paths, then sign into a supported agent, open a real Git project, and
finish a chat. On Linux, validate both the AppImage and the Debian package on the oldest supported
distro and check the launcher icon and sandbox. The Debian install leaves updates to the package manager.

## Gates before public distribution

- Set supported platform minimums and run fresh-install and upgrade checks on clean machines.
  Verify that Restart waits for an active chat, then relaunches with the updated daemon.
  On Linux, verify that Bubblewrap is installed and available to the daemon.
- Verify the macOS launch experience. An ad hoc signed build may require a per-app approval in
  Privacy & Security. For a Developer ID build, verify the signature and the notarization ticket.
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
