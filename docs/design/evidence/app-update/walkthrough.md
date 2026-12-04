# App update in the left rail

## Verification

Native macOS arm64 development build on the app-update branch, based on main at `7740410b`. The app used
the isolated walkthrough home and the synthetic 1.2.3 updater fixture. A 1440 × 900 logical window was
requested; macOS constrained the visible native window to 1440 × 781. The separate 900 × 700 native
test window could not be verified on this run.

1. Open ION. The download icon appears immediately above Settings for the offered update.
2. Click the icon. The rail shows a spinner when the size is unknown, then the percentage. The native
   accessibility tree reported “Downloading ion update: 42%” and a progress value of 42.
3. After the simulated install, the same slot shows a restart action.

The updater was simulated. No live release was checked, downloaded, installed, or published.

## Evidence

- [Available beside Settings](01-update-available.jpg)
- [Downloading, 42%](02-download-progress.jpg)
- [Restart ready](03-restart-ready.jpg)

## Design Lab

The rail example shows an update directly above Settings and changes to a 42% progress indicator on
click. The app and lab use the same exported rail styles.
