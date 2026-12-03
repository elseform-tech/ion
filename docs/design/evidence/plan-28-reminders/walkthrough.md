# Plan 28 · Reminders in Ions

## Verification

Native arm64 macOS debug bundles built from this change on 3 December 2026, using an isolated ion home and a synthetic Storefront project. Screenshots are 2× Retina. The 1440 × 900 calendar screenshots use executable SHA-256 prefix `cbbf8cbbf8bc`; the Activity and project screenshots use `aeb9b846499e` (1440 × 900) and `61ed1a06bc16` (900 × 700).

- In ion chief, use the calendar beside the chat to add a staging dashboard reminder. Ask the live ion to move the separate checkout ledger reminder. The calendar retains both schedules, including after a restart. Edit the dashboard schedule manually using the prefilled form, and ask ion chief to stop only the ledger reminder.
- In the compact Storefront chat, ask for a recurring reminder about comparing a chargeback fixture with a refund export. The calendar shows Monday, then Tuesday after the follow-up. Stop it by chat and confirm the calendar is empty.
- Open Activity. Its sidebar summary and Upcoming show the scheduled time and owner. The imminent delivery fixture was scheduled through the daemon API, with quiet hours off only in the isolated test home. It fired at 22:46 and moved from Upcoming to Today. Click the history entry to open the reminder in ion chief’s chat. The daemon recorded one reminder run and one notification event for the QA handoff, and started zero worker chats. In a separate recurring test, the next Storefront occurrence was brought forward in the isolated fixture. It delivered once and retained its normal Tuesday 09:15 slot in Upcoming.

The chat turns used live opencode DeepSeek V4.1 Flash Go and Claude Code fallback. The tour exposed a Claude Code tool discovery denial. After allowing the harness’s read-only tool lookup, the project reschedule and cancellation succeeded. Manual entries and delivery use the scheduler without an agent turn. Work routines retain their Settings controls.

## Design Lab

Opened the Ions calendar and its prefilled reminder editor in the Design Lab. Activity showed a scheduled reminder under Upcoming and the bell marker on a delivered reminder under Today.

## Evidence

- [1440 × 900 · Shared calendar after the chief moves one reminder](chief-shared-schedules-1440.jpg)
- [1440 × 900 · Manually editing the interval](chief-edit-form-1440.jpg)
- [1440 × 900 · Selective stop in the chief chat](chief-selective-stop-1440.jpg)
- [1440 × 900 · Saved interval](chief-manual-change-1440.jpg)
- [1440 × 900 · Manual stop clears the sidebar summary](chief-manual-stop-1440.jpg)
- [900 × 700 · Project conversation and recurring reminder](project-reminder-created-900.jpg)
- [900 × 700 · Moved to Tuesday](project-reminder-moved-900.jpg)
- [900 × 700 · Project reminder stopped](project-reminder-stopped-900.jpg)
- [1440 × 900 · Activity sidebar and Upcoming](activity-upcoming-1440.jpg)
- [1440 × 900 · One-time reminder in Today after delivery](activity-delivered-1440.jpg)
- [900 × 700 · Storefront calendar with the next Tuesday slot](project-recurs-900.jpg)
- [1440 × 900 · The recurring reminder in Today and Upcoming](activity-recurring-1440.jpg)
- [Daemon log and persisted schedule counts](scheduler-proof.txt)
