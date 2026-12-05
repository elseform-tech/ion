# Routine activity and plain chat disclosures

## Verification

Verified the packaged arm64 macOS candidate with disposable data at 1440 × 900 and 900 × 700. The Retina captures measure 2880 × 1800 and 1800 × 1400 pixels.

- Opened a real project worker’s Changes panel. Collapsing diffs leaves the file count and header visible. Expanding restores the patch. A file header toggles independently. Live OpenCode Go DeepSeek V4.1 Flash wrote and read back two small files in a disposable worktree; both appeared in the diff and the bulk controls applied to both. The free model reported that its usage was exhausted.
- Opened an actual earlier denial from the synthetic shop run. Its one-line summary disclosed the command, and folding it hid the command again.
- Opened Kiln & Field’s Routines pane, inspected the prefilled name, prompt and once schedule, and changed the name at both sizes. The saved schedule and one execution remained intact.
- Opened Activity with the real Catalog upkeep run. Before midnight the sidebar said one routine ran today; afterward it said one ran yesterday. The badge showed one configured routine even with no upcoming runs. Regression coverage verifies a retry and a follow-up do not count as additional executions, including a follow-up on a later day.
- The compact screenshots exposed an Activity badge wrapping onto a new row and routine fields clipping at the edge. Fixed both. A nonzero run cost below half a cent displays as less than one cent.
- Local production build, full check, code health, and 497 desktop tests passed. The CLI smoke covered help, status, projects, chats and questions.

## Evidence

| Surface | 1440 × 900 | 900 × 700 |
| --- | --- | --- |
| Routine activity | [Activity](native-wide-activity.jpg) | [Activity](native-compact-activity.jpg) |
| Project routine editor | [Routine editor](native-wide-routine-editor.jpg) | [Routine editor](native-compact-routine-editor.jpg) |
| File diffs | [Expanded](native-wide-diff-expanded.jpg), [collapsed](native-wide-diff-collapsed.jpg) | [Both files collapsed](native-compact-two-file-collapse.jpg) |
| Denial disclosure | [Opened](native-wide-denial-expanded.jpg) | [Opened](compact-denial-expanded.jpg), [folded](compact-denial-refolded.jpg) |

## Design Lab

The lab and native app share the new file and routine styles. The lab shows path and change counts alongside each file chevron, two labeled bulk icons, an inline denial disclosure, a labeled Routines button and an inline Activity badge. The two bulk controls were exercised in the lab at both viewport sizes.
