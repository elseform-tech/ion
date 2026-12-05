# Scheduled reports

## Verification

The Linux cloud build from `f5bfb60` plus this change used the stock tour's synthetic project configuration and a
fresh event database. Two already-due recurring reports ran through the real daemon and scheduler, with a simulated
agent and an in-memory keychain. Ion chief posted its questions report and storefront posted its refund report in its
own chat. The fake agent returns stock text. Activity showed each occurrence as Done and each next time under Upcoming.
Opening storefront's completed entry returned to its ion. No worker chat started.

The checked-in tests also cover report authorization, quiet hours, overlap with unrelated work, shutdown while a
report is in flight, restart, and explicit edits through the authenticated desktop API. A first run against the full
tour database had a deliberately seeded simulated quota limit and gave both reports a Failed outcome. Fresh evidence
uses the synthetic project setup without that limit.

On 5 December, a native arm64 macOS build from `310ef944` with the confirmation patch and main at `70f936ec`
used live opencode DeepSeek V4.1 Flash. In the 1280 × 784 window, ion chief offered a weekday report. Save created
one chief schedule and updated Activity. The storefront ion offered a Monday report. Not now dismissed it. The
stored schedules still held only the chief report, and the daemon listed no worker chats. An independent Grok Build
4.7 Fast run exercised the same chief save and project decline through the authenticated API.

The scheduling prompt stays below its cap at 3,680 characters for ion chief and 3,545 for the project ion. On the
updated prompt, opencode passed nine scoped reminder, injection, and read-only cases. A separate Grok read-only
case returned no answer on both the candidate and the main daemon. That case remains inconclusive.

## Evidence

- [Ion chief, 1440 × 900](chief-report-1440.png)
- [Ion chief, 900 × 700](chief-report-900.png)
- [Storefront ion, 1440 × 900](storefront-report-1440.png)
- [Storefront ion, 900 × 700](storefront-report-900.png)
- [Activity, both outcomes and next occurrences](activity-1440.png)
- [Chief's saved report in the native app](chief-report-native.jpg)
- [Storefront's report proposal in the native app](project-report-native.jpg)
- [Daemon and test output](verification.txt)

## Design Lab

The Lab's Ions screens show a scheduled report in both owner chats and in their Routines panels. The app uses the
same report icon, topic, recurrence and next occurrence. The proposal reuses the Lab's existing confirmation card
with Not now and Save. Activity uses its existing outcome indicators and opens the report's owner.
