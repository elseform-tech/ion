# Background task status

## Verification

Linux Chromium against the Ion development build based on `f5bfb60`, at 1440 × 900 and 900 × 700.
A real Node dev server listened on port 6091 in a synthetic checkout worktree. A real `pnpm test`
command passed one checkout test. A scripted adapter result passed its actual output and exit
code to the running daemon for the walkthrough. The running process was discovered through the
daemon's regular process scan.

1. Opened **Tasks** for the checkout chat. The running server showed its PID, port and **Stop**.
2. Opened the finished test. It showed exit code 0 and the captured test output in both windows.
3. Clicked **Stop**. The server moved to **Exited** without claiming an exit code for a process
   it had discovered. The completed test was still shown after the chat reloaded.

The focused automated suites passed, including repeated tool IDs across runs, event replay,
process disappearance, PID reuse, and the task panel. Two live opencode attempts with
`opencode/deepseek-v4.1-flash-free` and `opencode/nemotron-3.5-lightning-free` exhausted their
free quota before making a tool call. No authenticated model was called for this walkthrough.
The full tour initially stopped at Linux bubblewrap while preparing its fixture.

On 5 December, a native arm64 macOS build from `6fdf33cf` with the history patch and main at `70f936ec`
used live opencode DeepSeek V4.1 Flash Free in a synthetic checkout. At 1280 × 787, the Tasks tab showed the
loopback server's PID and port and a finished `node --test totals.test.cjs` entry with its actual output.
The provider did not return an exit code for that test result. Stop moved the server to Exited. Both records
were still present when the workspace reopened, and a separate check confirmed the PID had exited and the port
was closed. The agent's compound follow-up probe was refused by the gate. The original test and server start had
already succeeded.

The new tests verify the loading and error states and cap the number of remembered processes without dropping
rows from the current running list.

## Evidence

- [Running server beside finished test at 1440 × 900](01-wide.jpg)
- [The same workspace at 900 × 700](02-narrow.jpg)
- [Server after Stop, with the test result still open](03-stopped.jpg)
- [Native running server and real test output](running-task-native.jpg)
- [Native server after Stop](exited-task-native.jpg)

## Design Lab

The [Workspace scenario](../../ion-design-lab.html#workspace-scenario) uses the same Tasks row styles
as the app, with port, PID and Stop while running and expandable details for a finished command.
The scenario was checked at both mock window sizes.
