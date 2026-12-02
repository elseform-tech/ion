import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { createCodexAdapter } from "./index.js";

const fake = fileURLToPath(new URL("../test/fake-app-server.mjs", import.meta.url));
const make = () => createCodexAdapter({ which: () => process.execPath, prefixArgs: [fake] });

afterEach(() => vi.unstubAllEnvs());

it("reads the recorded Codex quota and plan without opening a thread", async () => {
  const log = join(mkdtempSync(join(tmpdir(), "ion-codex-usage-")), "rpc");
  vi.stubEnv("FAKE_CODEX_RPC_LOG", log);
  vi.stubEnv("FAKE_CODEX_IDLE_WINDOW", "1");
  expect(await make().readUsage?.(new AbortController().signal)).toEqual({
    billing: "subscription",
    plan: "Plus",
    windows: [
      { name: "5 h", usedPercent: 0, resetsAt: null },
      { name: "week", usedPercent: 12, resetsAt: "2026-11-25T09:00:00.000Z" },
    ],
  });
  const calls = readFileSync(log, "utf8").trim().split("\n");
  expect(calls.slice(0, 2)).toEqual(["initialize", "initialized"]);
  expect(calls.slice(2).sort()).toEqual(["account/rateLimits/read", "account/read"]);
});

it("marks only the full window when Codex reports a quota limit", async () => {
  vi.stubEnv("FAKE_CODEX_FULL_WINDOW", "1");
  expect(await make().readUsage?.(new AbortController().signal)).toMatchObject({
    limitedUntil: "2026-11-21T14:20:00.000Z",
    windows: [
      { name: "5 h", usedPercent: 100, status: "limited" },
      { name: "week", usedPercent: 12 },
    ],
  });
});

it("returns no reading when aborted during the quota request", async () => {
  const log = join(mkdtempSync(join(tmpdir(), "ion-codex-usage-")), "rpc");
  vi.stubEnv("FAKE_CODEX_RPC_LOG", log);
  vi.stubEnv("FAKE_CODEX_HANG_USAGE", "1");
  const abort = new AbortController();
  const reading = make().readUsage?.(abort.signal);
  try {
    await vi.waitFor(() => expect(readFileSync(log, "utf8")).toContain("account/rateLimits/read"));
  } finally {
    abort.abort();
  }
  expect(await reading).toBeNull();
});
