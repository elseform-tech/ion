import { expect, it, vi } from "vitest";
import { goUsage } from "./opencode-usage.js";

it("keeps a Go allowance scoped to Go models and does not project an idle reset", async () => {
  const request = vi.fn(async () =>
    Response.json({
      usage: {
        rolling: { status: "ok", percent: 0, resetsAt: "2030-01-01T04:30:00Z" },
        weekly: { status: "rate-limited", percent: 100, resetsAt: "2030-01-04T00:00:00Z" },
      },
    }),
  );
  const r = await goUsage("synthetic-demo-credential", new AbortController().signal, request);
  expect(request).toHaveBeenCalledWith(
    "https://opencode.ai/inference/go/v1/usage",
    expect.objectContaining({ redirect: "error", cache: "no-store" }),
  );
  expect(r).toEqual({
    billing: "subscription",
    plan: "Go",
    windows: [
      { name: "5 h", provider: "opencode-go", usedPercent: 0, resetsAt: null },
      {
        name: "week",
        provider: "opencode-go",
        usedPercent: 100,
        resetsAt: "2030-01-04T00:00:00.000Z",
        status: "limited",
      },
    ],
  });
});
