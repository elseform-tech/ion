# Installed app version

## Verification

Built the macOS arm64 release-profile app from `ab07572b` with
`scripts/package-desktop.sh 0.2.0` and the released daemon and CLI runtime.
Opened the separate ad-hoc-signed bundle with isolated app data. In Settings →
General, the line below Chats read **Version 0.2.0**. In the macOS menu,
**ion → About ion** showed **Version 0.2.0 (0.2.0)**. The bundle's
`CFBundleShortVersionString` was also `0.2.0`. The two version displays
work without a model call.

## Evidence

- [Settings → General in the 1440 × 789 native window](settings-wide.png)
- [Settings → General in the 900 × 700 native window](settings-compact.png)
- [Native About ion panel](about-ion.png)

## Design Lab

Added the version below Chats in the General mockup and the installed app.
Compared the label, its alignment with the Chats group, and its typography
at 1440 × 900 and 900 × 700 in the Design Lab. The native compact window
and the 1440-pixel-wide native window showed the same layout.
