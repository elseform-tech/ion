# Undo a new schedule from an ion chat

## Verification

The desktop development build on Linux Chromium used the Routine Undo change based on `f5bfb60`. The two chats used
synthetic prompts and a scripted MCP caller against the real daemon. No model turn ran.

- At 1440 × 900 in ion chief, the Monday refund ledger reminder showed **Undo**. Clicking it displayed **Schedule
  removed** and advanced the Activity summary to the remaining Storefront routine.
- At 900 × 700 in the Storefront ion, the Tuesday checkout work routine showed **Undo**. Clicking it removed that
  schedule and left Activity with **No routines scheduled**. The project card still displayed the removal after
  the daemon restarted, and the routine list was empty.
- The daemon tests cover both routine types across restart, a missing confirmation card, an interrupted removal,
  a later edit during recovery, an Undo from the wrong ion, duplicate work IDs, and a repeating reminder whose
  next delivery advanced. The five focused suites passed 71 tests with the Linux sandbox and worktree fixes
  applied. [Automated checks](checks.txt)

The packaged arm64 macOS app used the integrated Routine Undo candidate. Live opencode DeepSeek V4.1 Flash
Go created a synthetic refund-ledger reminder from the chief chat. I clicked Undo. The card showed **Schedule
removed**, Activity showed **No routines scheduled**, and the reminder stayed gone after restarting the daemon.
In a separate live opencode API run, the project work routine also saved and was undone. Wrong-owner Undo was
refused and repeating the correct Undo made no second schedule change.

## Design Lab

The Ions example shows the calendar icon, schedule, Undo button, and removal status used by the app. The example's
Undo updated the card at both window sizes.

## Evidence

- [Ion chief reminder at 1440 × 900](chief-1440-before.png)
- [Ion chief reminder removed](chief-1440-after.png)
- [Storefront work routine at 900 × 700](storefront-900-before.png)
- [Storefront work routine removed](storefront-900-after.png)

- [Native live chief reminder](chief-native-before.jpg)
- [Native chief after Undo](chief-native-after.jpg)
