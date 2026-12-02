import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

// The account RPCs observed in the no-prompt probe (docs/research/live-usage.md).
const responses = new Map([
  ["initialize", { protocolVersion: 1 }],
  [
    "_x.ai/billing",
    {
      config: {
        creditUsagePercent: 4,
        currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", end: "2026-12-07T12:51:09.615+00:00" },
      },
      subscription_tier: "SuperGrok",
    },
  ],
  [
    "_x.ai/auth/check_subscription",
    { authenticated: true, meta: { subscription_tier: "SuperGrok", email: "private@example.test" } },
  ],
]);

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  appendFileSync(process.env.FAKE_ACP_RPC_LOG, `${method}\n`);
  if (!responses.has(method)) throw new Error(`Unexpected method ${method}`);
  const result = responses.get(method);
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
});
