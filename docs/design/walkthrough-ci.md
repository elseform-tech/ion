# Walkthrough and Design Lab check

The GitHub check runs on every pull request. It looks for changes under `apps/desktop/src/`,
`apps/desktop/src-tauri/src/`, `apps/desktop/src-tauri/tauri.conf.json`, `packages/design-system/src/`,
and `apps/cli/src/`. Test files and fixture directories do not trigger it. The walkthrough rule in
AGENTS.md still applies to changes outside those paths.

For a change the check covers, update the local ion walkthrough and add a review copy at
`docs/design/evidence/<change>/walkthrough.md`. This is the copy GitHub Actions can read. Keep synthetic
screenshots or recordings beside the entry. For CLI-only changes, a checked-in text capture of the command
also works. Use Markdown links with relative paths and filenames without spaces.

```markdown
# Delegated worker preview

## Verification

Native arm64 build from the commit under review. Opened the delegated preview at 1440 × 900 and 900 × 700.
The simulated worker replied while the reader was at the bottom, and the long preview followed the reply.

## Evidence

[Wide window following the latest reply](worker-preview.jpg)

## Design Lab

The existing mockup already shows the intended layout. The change restores scrolling behavior in the native preview.
```

Update `ion-design-lab.html` when the product design changes. When the current lab still matches, use the
Design Lab section to say what you compared and why it still applies. At least one linked evidence file
must be added or updated in the PR. For desktop or design-system changes, that file must be a screenshot or
recording. The check validates the entry and links. Reviewers verify what the tour evidence shows.

To check a committed branch locally, run `python3 scripts/check-walkthrough.py origin/main HEAD`.
