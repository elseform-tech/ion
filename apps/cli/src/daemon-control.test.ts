import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { stopDaemon } from "./daemon-control.js";

const { pid } = vi.hoisted(() => ({ pid: 28_801 }));

vi.mock("@ion/client", () => ({
  readDaemonInfo: () => ({ pid, port: 1, token: "fake" }),
  connect: async () => ({ call: async () => ({ pid }), close: () => {} }),
}));

// PR #119: stopping the ACP process and removing its temporary session can take longer than five seconds.
it("allows delayed session cleanup before force-killing the daemon", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ion-daemon-stop-"));
  vi.useFakeTimers();
  let stoppedAt = Infinity;
  const kill = vi.spyOn(process, "kill").mockImplementation((_pid, signal) => {
    if (signal === "SIGTERM") stoppedAt = Date.now();
    if (signal === 0 && Date.now() >= stoppedAt + 8_000) throw new Error("gone");
    return true;
  });
  try {
    const stopped = stopDaemon(dir);
    await vi.runAllTimersAsync();
    expect(await stopped).toBe("stopped");
    expect(kill).toHaveBeenCalledWith(pid, "SIGTERM");
    expect(kill.mock.calls.map(([, signal]) => signal)).not.toContain("SIGKILL");
  } finally {
    kill.mockRestore();
    vi.useRealTimers();
  }
});
