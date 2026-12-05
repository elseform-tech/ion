# Failed routine starts in Activity

## Verification

The native app showed the failed Lantern Shop routine in Activity. Opening the row reached the worker chat, where the startup error was visible. The launch failure was simulated using the same events observed in the live maintenance comparison.

## Evidence

[Native accessibility capture](native-activity.txt)

## Design Lab

The Activity design already defines the failed state and its icon. The daemon now supplies an existing failed-row state when a worker ends before its startup timestamp is available.
