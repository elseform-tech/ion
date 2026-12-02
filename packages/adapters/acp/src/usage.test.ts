import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { createAcpAdapter, GROK_BUILD, OPENCODE } from "./index.js";

const fake = fileURLToPath(new URL("../test/fake-grok-usage.mjs", import.meta.url));

afterEach(() => vi.unstubAllEnvs());

it("reads Grok's verified weekly limit without a session", async () => {
  const root = mkdtempSync(join(tmpdir(), "ion-grok-usage-"));
  const log = join(root, "rpc");
  vi.stubEnv("FAKE_ACP_RPC_LOG", log);
  const adapter = createAcpAdapter(
    { ...GROK_BUILD, args: [fake] },
    { which: () => process.execPath, probes: () => ({ root }) },
  );
  expect(await adapter.readUsage?.(new AbortController().signal)).toEqual({
    billing: "subscription",
    plan: "SuperGrok",
    windows: [{ name: "week", usedPercent: 4, resetsAt: "2026-12-07T12:51:09.615Z" }],
  });
  const calls = readFileSync(log, "utf8").trim().split("\n");
  expect(calls[0]).toBe("initialize");
  expect(calls.slice(1).sort()).toEqual(["_x.ai/auth/check_subscription", "_x.ai/billing"]);
  expect(readdirSync(root)).toEqual(["rpc"]);
  expect(createAcpAdapter(OPENCODE).readUsage).toBeUndefined();
});
