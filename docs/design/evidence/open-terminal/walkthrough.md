# Open Terminal Here

## Verification

Built the desktop, daemon, and CLI from `codex/ion-terminal` on top of `f5bfb60`. Opened the
synthetic Pricing headline chat and its workspace in Chromium on Linux. The Open Terminal Here
action appeared at 1440 × 900 and 900 × 700. Clicking it reached the daemon and attempted the
Linux launcher. The launcher failed on this display, and the workspace showed the error while
keeping the Changes tab selected.

On a separate, authenticated Linux test display, clicked the same action from the 900 × 700
app with bubblewrap active. The daemon opened XFCE Terminal. The terminal's Bash process
reported the exact path of the synthetic Git worktree as its working directory.

The daemon test checked that the launcher receives the selected worktree as its working directory
and that an immediate launcher failure reaches the desktop. Another test checked that an agent's
run key cannot request a desktop terminal. The browser used a synthetic chat. The packaged Tauri
app and macOS Terminal remain to be verified.

## Evidence

- [Workspace action at 1440 × 900](workspace-1440x900.png)
- [Launcher error at 900 × 700](workspace-900x700.png)
- [Native Linux terminal in the chat's worktree](terminal-worktree-linux.png)

## Design Lab

The main workspace shows Open Terminal Here as a toolbar action, using the same icon and position
as the desktop. The action opens a separate window and keeps the selected workspace tab.
