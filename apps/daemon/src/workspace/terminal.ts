import { execFile, spawn } from "node:child_process";
import { UserError } from "../api/errors.js";

const cannotOpen = () => new UserError("Couldn't open Terminal");
const LAUNCH_GRACE_MS = 500;
const desktopEnv =
  /^(HOME|USER|LOGNAME|SHELL|PATH|LANG|LC_\w+|DISPLAY|XAUTHORITY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)$/;

/** Launches the user's terminal in an already checked chat worktree. */
export function openTerminal(worktree: string): Promise<void> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => desktopEnv.test(key)));
  if (process.platform === "darwin") {
    return new Promise((resolve, reject) => {
      execFile("/usr/bin/open", ["-b", "com.apple.Terminal", worktree], { env, timeout: 5000 }, (error) =>
        error ? reject(cannotOpen()) : resolve(),
      );
    });
  }
  if (process.platform !== "linux" || !(env.DISPLAY || env.WAYLAND_DISPLAY))
    return Promise.reject(cannotOpen());
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/x-terminal-emulator", [], {
      cwd: worktree,
      env,
      detached: true,
      stdio: "ignore",
    });
    // Some terminal launchers hand off immediately, others keep running until the window closes.
    const ready = setTimeout(() => {
      child.unref();
      resolve();
    }, LAUNCH_GRACE_MS);
    child.once("error", () => {
      clearTimeout(ready);
      reject(cannotOpen());
    });
    child.once("exit", (code) => {
      clearTimeout(ready);
      if (code === 0) resolve();
      else reject(cannotOpen());
    });
  });
}
