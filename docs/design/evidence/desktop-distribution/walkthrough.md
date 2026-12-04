# ION desktop distribution preview

## Verification

- Built the arm64 macOS app with ION's daemon, CLI, Node 24.23.0, and the platform SQLite module bundled under its resources.
- Launched a relocated preview bundle with fresh, isolated data. Native macOS reached **Start here**. The daemon process was running the copy of Node inside the relocated app, and its freshly created SQLite database passed `PRAGMA quick_check`. No provider sessions, real projects, or regular ION data were used.
- Created a local drag-to-Applications DMG. The host could not mount the image in this session; the launch check used the separately relocated app instead. The preview is ad-hoc signed, not notarized.
- The Linux AppImage and Debian package recipes and manual CI workflow are in this change, but no Linux artifacts were built or tested. Public signing and a clean-machine test, including an update between packaged releases, remain release gates.

## Evidence

1. [The ion chief desktop icon](01-ion-chief-icon.png): the static avatar artwork used to generate the native bundle assets.
2. [Packaged first run](02-packaged-first-run.jpg): native macOS window, running the packaged preview with isolated test data.

## Design Lab

No Design Lab update: this change concerns native packaging and OS-level icon assets. The packaged startup error reuses the existing down screen with copy that no longer assumes a source checkout.
