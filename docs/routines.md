# Routines and Activity (Plan 10)

## Reminders in ion chats (Plan 28)

In ion chief or a project's ion, ask for a reminder at a specific time, in a number of minutes or hours,
or on a daily, weekday, or weekly schedule. For example, “Remind me Mondays at 9 to check the refund ledger.”
Follow up with “move that reminder to Tuesdays at 10” or “stop the refund ledger reminder.” For a day-only
to-do, the existing morning nudge still applies.

To set one up by hand, open the calendar beside the ion’s chat and choose Add reminder. Enter the prompt and choose its schedule. Use the pencil to move or edit it and the square to stop it. Chat changes appear in the same list.

An ion confirms a saved change in its chat. Click **Undo** on a newly scheduled reminder or work routine
to stop future runs of the schedule as originally saved. A reminder posts in the ion's chat when due and
sends a system notification.
Quiet hours defer delivery. If ion was closed during several recurring slots, it delivers once and resumes
the schedule. A project ion can see its own reminders. Ion chief can also see reminders from shared projects.
Activity shows scheduled reminders under Upcoming and delivered reminders under Today or Yesterday. Pause all holds delivery. Existing work routines appear in the panel and are editable in project Settings.

## Scheduled reports

Ask ion chief or a project's ion to post a summary at a set time. For example, “Every weekday at 9, summarize
the questions waiting on me.” Click Save on the card to confirm the topic and time. The report appears in that ion's chat. It reads the records that ion can see.
Use the Routines panel to edit or stop the report. Activity shows when it is due and how its last run ended.
Quiet hours defer the report. If ion was closed during several recurring slots, it processes the report once
and resumes the schedule. A slot that's already started isn't repeated after shutdown. Later due reports stay
scheduled. Rescheduling a report in chat also asks you to save the new time.
[Walkthrough](design/evidence/scheduled-reports/walkthrough.md)

## Project work routines

Ask a project ion to schedule work in its own project. For ion chief, choose a project in the
Ions sidebar or name it in your message. If the project is missing, ion chief asks before
creating the routine. Use a one-time schedule or a repeating one. For example, “Tomorrow at
9, rebuild the checkout refund fixture report. Use the existing inputs and only write the
Markdown report in the worker's worktree.” Follow up to move or stop it by name.

A routine is something a project's ion does on a schedule. When it's due, the ion starts a chat for it, the same
way it does when you message it: a chat marked `by: "ion"`, always in Auto, on the ion's agent. The chat is titled
by the routine's name and briefed with its text. The worker edits its own worktree. Ion's tool
checks use your original request, alongside the worker brief. Activity shows the upcoming
schedule and then the worker's run in Today or Yesterday.

Project work can also run when one of your chats in that project fails or finishes successfully.
For example, “When a storefront chat fails, start a read-only review of the test failure.” Chats
started by an ion cannot trigger these routines. Activity lists the event next to the routine.

## Where they live

In your config, under their project (`default` has no ion, so no routines):

```toml
[[projects]]
id = "storefront"
path = "/Users/you/code/storefront"

[[projects.routines]]
id = "morning-check"      # from the name; unique in the project
name = "Morning check"    # the chat's title
when = "weekdays 09:00"
text = "Run the tests and say what broke."
on = true
effort = "low"            # optional: else the project's effort
skip = "2026-11-20T08:00:00.000Z"   # optional: the one run you skipped

[routines]
paused = true             # optional: pause all
```

## When

Repeating schedules use local time in these forms (`@ion/schema` `parseWhen`, `nextRun`; `@ion/config` checks the same format):

| Form | Runs |
|---|---|
| `daily 09:00` | every day at 9:00 |
| `weekdays 09:00` | Monday to Friday at 9:00 |
| `mon 09:00` … `sun 09:00` | that day each week |
| `every 4h` (1–23) | on the hours counted from midnight: 0:00, 4:00, 8:00… (`every 5h`: 0, 5, 10, 15, 20, then 0) |
| `on chat-failed` | when a chat you started in that project fails |
| `on chat-finished` | when a chat you started in that project finishes successfully |

`nextRun(when, from)` is the first slot strictly after `from`.

## How the daemon runs them

`apps/daemon/src/scheduler/routines.ts` looks once at start and then once a minute.

- Each slot runs at most once. Every slot handled is a `routine.ran` event (`due` is the slot), so a restart knows
  which ran.
- Slots missed while ion was stopped run once at start, as the latest of them, not once per slot.
- A routine that's off, or every routine while pause all is on, lets its slots pass. Turned back on (or added, or
  given a new time), it waits for its next slot.
- A skipped slot is recorded (`skipped: true`), and the skip leaves your config.
- When the chat can't start (no agent ready), `routine.ran` says why, and the ion says so in its chat.
- Run now (`routine.run`) starts it whatever its schedule (`by: "you"`, `due: null`). The schedule stays.
- An event routine starts listening when saved. Pausing discards events until it resumes. A burst of
  outcomes can start one run. Further outcomes within 15 minutes do not start another. The event is
  claimed before starting work so a restart cannot repeat it. If the daemon stops between claiming
  and starting work, you can still choose Run now.

## Commands

`routine.add`, `routine.update` (any field; `skip: true` skips the next run, `false` undoes it), `routine.remove`,
`routine.undo` (the chat's Undo for a newly created schedule),
`routine.run`, `routines.pause`, and `activity.list`: every routine's next run (soonest first, then the paused ones),
with its ion, project and effort, plus the runs of chats ions started today and yesterday (local days), each with its title, ion,
the routine that started it, how it ended, its cost and when it started.

## CLI

```
ion routines                         # list: id, project, when, next run
ion routines add "Morning check" -p storefront -w "weekdays 9:00" -d "Run the tests." [--effort low]
ion routines add "Review failures" -p storefront -w "on chat-failed" -d "Summarize the test failure."
ion routines run morning-check       # -p when two projects have that id
ion routines remove morning-check
```

## App

- The Ions panel's Activity row: the next reminder or work routine ("Next: storefront · 9:00"), or "No routines scheduled".
- The Activity page: Pause all; Upcoming, each with run now, skip next and pause; Today and Yesterday.
- An ion's Settings page: a Routines group, a row per routine (when, what it does, effort, next run, on/off,
  remove), and Add routine (name, when from a picker, what to do).
