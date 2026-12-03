import { afterEach, expect, it, vi } from "vitest";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { createClaudeCodeAdapter } from "./index.js";

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query: vi.fn() }));

const make = () => createClaudeCodeAdapter({ which: () => "/test/claude" });

const week = "2026-12-05T13:00:00.000Z";
const recorded = {
  subscription_type: "max",
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 0, resets_at: "2026-11-29T18:00:00Z" },
    seven_day: { utilization: 68, resets_at: week },
    seven_day_oauth_apps: { utilization: 91, resets_at: week },
    model_scoped: [
      { display_name: "Fable", utilization: 12, resets_at: week },
      { display_name: "Unknown model group", utilization: 95, resets_at: week },
    ],
  },
};

function mockQuery() {
  const quota = vi.fn(async () => recorded);
  const close = vi.fn();
  const accountInfo = vi.fn(async () => ({ subscriptionType: "Claude Max", email: "private@example.test" }));
  vi.mocked(query).mockReturnValue({
    accountInfo,
    close,
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: quota,
  } as unknown as ReturnType<typeof query>);
  return { quota, close, accountInfo };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it("reads Claude Code's recorded quota with no prompt, persistence, settings or transcript scan", async () => {
  const { quota, close, accountInfo } = mockQuery();
  vi.stubEnv("ANTHROPIC_API_KEY", "synthetic");
  vi.stubEnv("CLAUDECODE", "1");
  vi.stubEnv("CLAUDE_CODE_ENTRYPOINT", "cli");
  expect(await make().readUsage?.(new AbortController().signal)).toEqual({
    billing: "subscription",
    plan: "Max",
    windows: [
      { name: "5 h", usedPercent: 0, resetsAt: null },
      { name: "week", usedPercent: 68, resetsAt: week },
      { name: "week", model: "fable", usedPercent: 12, resetsAt: week },
    ],
  });
  expect(quota).toHaveBeenCalledWith({ skipBehaviors: true });
  expect(accountInfo).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  const call = vi.mocked(query).mock.calls[0]?.[0];
  expect(call?.options).toMatchObject({
    settingSources: [],
    persistSession: false,
    strictMcpConfig: true,
    pathToClaudeCodeExecutable: "/test/claude",
  });
  expect(call?.options?.env).not.toHaveProperty("ANTHROPIC_API_KEY");
  expect(call?.options?.env).not.toHaveProperty("CLAUDECODE");
  expect(call?.options?.env).not.toHaveProperty("CLAUDE_CODE_ENTRYPOINT");
  expect(typeof call?.prompt).toBe("object");
  if (typeof call?.prompt === "object")
    expect(await call.prompt[Symbol.asyncIterator]().next()).toEqual({
      value: undefined,
      done: true,
    });
});

it("returns no reading and closes the SDK when the experimental request fails", async () => {
  const { quota, close } = mockQuery();
  quota.mockRejectedValue(new Error("unsupported method"));
  expect(await make().readUsage?.(new AbortController().signal)).toBeNull();
  expect(close).toHaveBeenCalledOnce();
});
