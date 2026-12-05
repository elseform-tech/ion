# Terminal inside the workspace

## Verification

Built the packaged arm64 macOS app from PR #105 at `a05bdad4` with the embedded Terminal patch.
In the isolated tour, opened Morning check, opened its workspace, and clicked Terminal. The shell
appeared in the existing workspace panel. At 900 × 700, `pwd` returned the chat's worktree and
`stty size` returned 32 rows by 47 columns. Switched to Files and back, and the same shell and its
output were still visible. At 1440 × 789, the test display's maximum height, `stty size` reported
37 rows by 47 columns. Hiding the workspace closed the recorded shell PID.

The desktop tests cover the native-only tab, tab switching and keyboard shortcuts while the shell
has focus. The Rust test exercises a real pseudoterminal, verifies the working directory, and
checks that the workspace lookup rejects traversal and symbolic links. The screenshot uses a
synthetic chat.

## Evidence

- [Packaged macOS app with a shell inside the workspace](embedded-native-macos.jpg)

## Design Lab

The workspace mock shows Terminal alongside Changes, Files, Preview, and Tasks. The size, labels, icon,
and bounds match the packaged macOS workspace. The Terminal surface follows the workspace width
and uses the shared panel colors and monospace font.
