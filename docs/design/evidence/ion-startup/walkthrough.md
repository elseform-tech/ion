# ion chief on startup

## Verification

Native Apple Silicon Tauri debug bundle, using separate empty test data, bundled Node and the local ION daemon. No real agent was called. A launcher fixture exited on the first attempt, simulating a daemon that never became ready. The window showed **ion couldn't start** and **Try again**. Clicking once returned to **Starting the local engine…** with ion chief in motion. The fixture briefly delayed the second launch, then started the real local daemon. The same window reached **Start here**. There is no percentage or extra success-screen delay.

The connecting stage and immediate retry are also covered by focused component and connection tests. The startup avatar uses the design system's existing reduced-motion behavior; the manual run used normal motion. The captures use a 1280 × 781 logical native window and precede the final change that prevents excess vertical scroll on the startup screen.

## Evidence

- [Failure offers Try again](01-startup-retry.jpg)
- [Startup displays ion chief and the real stage](02-ion-chief-starting.jpg)
- [A second frame during the same startup stage](03-ion-chief-next-frame.jpg)
- [The same window at first run after retry](04-startup-recovered.jpg)

## Design Lab

The Startup section shows the two live stages and the retry state using the same avatar, type, and copy. No progress values are simulated in the app.
