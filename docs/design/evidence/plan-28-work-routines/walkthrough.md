# Plan 28 · Project work routines

## Verification

Native arm64 macOS debug builds on 3 December 2026 from the work-routine change, based on `c9aa3747`. Executable SHA-256 prefixes `d064a0e3789c` (1440 × 900) and `ac94e90241ee` (900 × 700). Used an isolated ion home containing separate synthetic Storefront and Payments repositories.

1. With All projects selected, ask ion chief to schedule a release QA summary without naming a repository. It asks which repository and Activity stays empty.
2. Select Storefront in the Ions sidebar. Ask ion chief to run the refund fixture review once in two minutes and write only the Markdown report in the worker worktree. The prompt specifies the input, expected output and checks, and forbids a commit. Ion chief saves the single schedule in Storefront. Payments stays empty. No worker chat exists yet.
3. Leave the app in Activity until the real scheduler tick. It starts one worker chat from the schedule, with Auto access. No Run now action or clock override was used.
4. Open the worker from Activity and show Changes. The live worker wrote only `refund-qa-summary.md`. It found RF-201 at +1 cent and two matching rows. The source checkout and Payments stayed clean, the fixture CSV matched byte for byte, and both Storefront HEADs matched. The one-time routine moved out of Upcoming, and the completed run appeared in Today at both sizes.

Ion chief and the worker used live opencode. The daemon record gives the worktree branch, outcome and hardware clock times.

## PR review checks

Verified on macOS with isolated fixtures that an elapsed one-time routine stays stopped after a pause and restart, a removed routine stays stopped while an earlier dispatch finishes, and the CLI can remove a completed one-time routine. The ACP regression checks the actual child PID after the session closes. The live conversation evals exercise project clarification, scheduling, moving and stopping through ion chief. The timed worker write is recorded in the native tour above.

## Design Lab

The project-work walkthrough shows choosing a project, scheduling in chat, and following the resulting worker chat through Activity.

## Evidence

- [1440 × 900 · Clarification with no project selected](ask-project-1440.jpg)
- [1440 × 900 · Scheduled once in the selected project](selected-project-1440.jpg)
- [1440 × 900 · Upcoming work before the slot](work-upcoming-1440.jpg)
- [1440 × 900 · Worker running after the slot](work-running-1440.jpg)
- [1440 × 900 · Worker report and single-file diff](worker-report-1440.jpg)
- [900 × 700 · Completed run in Today](work-done-900.jpg)
- [900 × 700 · Worker report and diff](worker-report-900.jpg)
- [Scheduler record, clean source checkout and verified output](worktree-proof.txt)
- [PR review and provider test output](review-checks.txt)
