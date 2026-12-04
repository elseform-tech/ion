import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { openTerminal } from "./terminal.js";

vi.mock("node:child_process", () => ({ execFile: vi.fn(), spawn: vi.fn() }));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

it.skipIf(process.platform !== "linux")(
  "uses the checked directory and surfaces an immediate launcher failure",
  async () => {
    vi.stubEnv("DISPLAY", ":1");
    vi.stubEnv("ION_RUN_KEY", "fixture-key");
    const child = new EventEmitter();
    vi.mocked(spawn).mockReturnValue(child as ReturnType<typeof spawn>);
    const path = "/worktrees/receipt fix";
    const pending = openTerminal(path);
    expect(spawn).toHaveBeenCalledWith(
      "/usr/bin/x-terminal-emulator",
      [],
      expect.objectContaining({
        cwd: path,
        env: expect.not.objectContaining({ ION_RUN_KEY: expect.anything() }),
      }),
    );
    child.emit("exit", 1);
    await expect(pending).rejects.toThrow("Couldn't open Terminal");
  },
);
