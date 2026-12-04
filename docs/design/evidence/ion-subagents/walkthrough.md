# Ion-launched subagents

## Verification

The desktop UI ran in Chromium on Linux against the local tour daemon, from the branch under review based on
`f5bfb60`. Both subagent outcomes were simulated. Expand the storefront chat list and open **Review checkout
rounding**. Use **Open Refund review** and **Open Test trace** in the chat to switch between the result and the
failure. The Subagents tab opens, the selected row receives focus, and its task and elapsed time are visible.
Switch to **Pricing headline** and back to verify both outcomes are available again.

The daemon test used two concurrent calls to the same reviewer. It verified that the two invocation IDs kept their
own tasks, model report, and terminal outcomes. Desktop tests verified exact-row focus, reopening and a stopped
parent. They also checked that the raw tool step folds only when the parent run has the matching receipt.

The Linux tour's shared config path failed with bubblewrap. The screenshot run used a disposable fake-agent tour
without bubblewrap and started the web UI manually after the tour seeded its chats and reached a Linux keychain
error. The review copy records the simulation. Native macOS and a live, signed-in provider remain to be checked.

## Evidence

- [1440 × 900 with the refund findings open](subagents-1440x900.png)
- [900 × 700 with the test trace failure open](subagents-900x700.png)

## Design Lab

The existing [workspace scenario](../../ion-design-lab.html#workspace-scenario) defines the Subagents tab, the chat
shortcut, and the task, status, and result rows. Both sizes use those controls and the 16-pixel worker face from the
[worker study](../../ion-design-lab.html#worker-avatar-study). The Lab keeps its existing sketch.
