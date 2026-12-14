# Production desktop installer and updater

## Verification

Built the production macOS package from the release changes in `e9c088cc` on native Apple Silicon
with `package-desktop.sh --updates`. Finder showed the **ion** app icon, Applications shortcut,
first-launch guide, and offline help. The mounted bundle uses `tech.elseform.ion`. Verified the
DMG checksum, macOS app signature, and the published-format updater signature and signed version.

Ran a separate native upgrade from 0.1.0 to 0.1.1 with the repository's isolated updater fixture.
The user could click the update icon, watch the download, and restart into the new version.
The fixture used a disposable key and app data. Neither check called a model.

## Evidence

- [Production package output and native Finder capture](native-verification.txt)
- [Hosted production-profile package run](https://github.com/elseform-tech/ion/actions/runs/49421344737)

## Design Lab

Compared the update rail control, progress, and Restart action to the existing signed-update
walkthrough. The release changes the installer name and enables the existing controls. The app
interface and Design Lab still match.

GitHub Actions receives the public key only. On the trusted release host, the downloaded
update archive and AppImage are signed and then staged with the manifest. The local packaging
test above used the same signature format and verified the signed version.
