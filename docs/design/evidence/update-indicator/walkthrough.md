# App update indicator

## Verification

On December 5, 2026, an isolated native arm64 macOS build from main at 3f3e09e0 with the indicator fix ran against the repository's local HTTPS update fixture. The app opened with no update button when the feed returned HTTP 204. After the fixture offered the signed 0.1.1 update, 0.1.0 showed Update ion to 0.1.1 immediately above Settings. Clicking it showed download progress and then Restart ion to finish update. After restarting, the local app was at 0.1.1, strict code-signature verification passed, and the same feed no longer produced an update button.

The focused desktop tests reproduce stale offers after a failed feed check and after the offered version is withdrawn during installation. Both fail on the original code and pass with this change.

## Evidence

[Native rail after updating to 0.1.1](up-to-date-macos.jpg)

## Design Lab

The rail retains the existing Update ion slot above Settings while an update is offered or in progress. The up-to-date window follows the regular rail in the Design Lab with no update control above Settings.
