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
uses the synthetic project setup without that limit. Native macOS and logged-in provider runs were not part of this check.

The prompt budget check caught the added scheduling guidance pushing ion chief to 3,729 characters. The shorter
guidance keeps the same scheduling choices, project rules and requirement for clear edits. The prompt tests passed at
3,698 characters for ion chief and 3,563 for the project ion. The walkthrough above covers the same report flow.

## Evidence

- [Ion chief, 1440 × 900](chief-report-1440.png)
- [Ion chief, 900 × 700](chief-report-900.png)
- [Storefront ion, 1440 × 900](storefront-report-1440.png)
- [Storefront ion, 900 × 700](storefront-report-900.png)
- [Activity, both outcomes and next occurrences](activity-1440.png)
- [Daemon and test output](verification.txt)

## Design Lab

The Lab's Ions screens show a scheduled report in both owner chats and in their Routines panels. The app uses the
same report icon, topic, recurrence and next occurrence. Activity uses its existing outcome indicators and opens the
report's owner.
