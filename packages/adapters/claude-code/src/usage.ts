import { query, type SDKControlGetUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import { createEventQueue } from "@ion/adapter-kit";
import type { UsageReading, UsageWindow } from "@ion/schema";
import { FALLBACK_MODELS } from "./capabilities.js";
import { loginOnlyEnv } from "./cli.js";

const PLANS = new Map([
  ["pro", "Pro"],
  ["max", "Max"],
  ["team", "Team"],
  ["enterprise", "Enterprise"],
]);

const planOf = (value: unknown) =>
  typeof value === "string" ? PLANS.get(value.toLowerCase().replace(/^claude /, "")) : undefined;

function usageEnv(): NodeJS.ProcessEnv {
  const env = loginOnlyEnv();
  delete env.CLAUDECODE;
  for (const key of Object.keys(env))
    if (key.startsWith("CLAUDE_CODE_") && key !== "CLAUDE_CODE_OAUTH_TOKEN") delete env[key];
  return env;
}

/** An idle SDK query sends control requests only. No user message is ever added to its prompt queue. */
export async function readClaudeUsage(binaryPath: string, signal: AbortSignal): Promise<UsageReading | null> {
  if (signal.aborted) return null;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  const abortController = new AbortController();
  const stop = () => abortController.abort();
  deadline.addEventListener("abort", stop, { once: true });
  const prompt = createEventQueue<never>();
  let idle: ReturnType<typeof query> | undefined;
  try {
    idle = query({
      prompt,
      options: {
        abortController,
        pathToClaudeCodeExecutable: binaryPath,
        env: usageEnv(),
        settingSources: [],
        persistSession: false,
        strictMcpConfig: true,
        tools: [],
      },
    });
    const [usage, account] = await Promise.all([
      idle.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
      idle.accountInfo().catch(() => null),
    ]);
    if (deadline.aborted) return null;
    const plan = planOf(usage?.subscription_type) ?? planOf(account?.subscriptionType);
    const windows = usage?.rate_limits_available === true ? usageWindows(usage.rate_limits) : [];
    return plan || windows.length ? { billing: "subscription", windows, ...(plan ? { plan } : {}) } : null;
  } catch {
    return null;
  } finally {
    deadline.removeEventListener("abort", stop);
    idle?.close();
    prompt.end();
  }
}

type Limits = SDKControlGetUsageResponse["rate_limits"];
type Window = NonNullable<Limits>["five_hour"];

function windowOf(name: string, raw: Window, model?: string): UsageWindow | null {
  const percent = raw?.utilization;
  if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  const reset = typeof raw?.resets_at === "string" ? Date.parse(raw.resets_at) : NaN;
  return {
    name,
    usedPercent: percent,
    resetsAt: percent > 0 && Number.isFinite(reset) ? new Date(reset).toISOString() : null,
    ...(model ? { model } : {}),
  };
}

function usageWindows(limits: Limits): UsageWindow[] {
  if (!limits) return [];
  const scoped = Array.isArray(limits.model_scoped)
    ? limits.model_scoped.map((row) => {
        const model = FALLBACK_MODELS.find((m) => m.label === row?.display_name)?.id;
        return model ? windowOf("week", row, model) : null;
      })
    : [windowOf("week", limits.seven_day_opus, "opus"), windowOf("week", limits.seven_day_sonnet, "sonnet")];
  return [windowOf("5 h", limits.five_hour), windowOf("week", limits.seven_day), ...scoped].filter(
    (w): w is UsageWindow => w !== null,
  );
}
