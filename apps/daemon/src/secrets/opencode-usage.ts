import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { UsageReading, UsageWindow } from "@ion/schema";

const ENDPOINT = "https://opencode.ai/inference/go/v1/usage";
type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue =>
  value && typeof value === "object" ? (value as ObjectValue) : {};

function windowOf(name: string, value: unknown): UsageWindow[] {
  const { status, percent, resetsAt } = object(value);
  if (status !== "ok" && status !== "rate-limited") return [];
  if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) return [];
  const reset = typeof resetsAt === "string" ? Date.parse(resetsAt) : NaN;
  return [
    {
      name,
      provider: "opencode-go",
      usedPercent: percent,
      resetsAt: percent > 0 && Number.isFinite(reset) ? new Date(reset).toISOString() : null,
      ...(status === "rate-limited" ? { status: "limited" } : {}),
    },
  ];
}

/** Only the first-party Go endpoint receives this key. No raw response or error leaves this module. */
export async function goUsage(
  key: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<UsageReading | null> {
  try {
    const response = await request(ENDPOINT, {
      headers: { Authorization: `Bearer ${key}` },
      signal,
      redirect: "error",
      cache: "no-store",
    });
    if (response.status === 401) return { windows: [] };
    if (!response.ok) return null;
    const usage = object(object(await response.json()).usage);
    const windows = [
      ...windowOf("5 h", usage.rolling),
      ...windowOf("week", usage.weekly),
      ...windowOf("month", usage.monthly),
    ];
    return windows.length ? { windows, billing: "subscription", plan: "Go" } : null;
  } catch {
    return null;
  }
}

export async function readOpencodeUsage(home: string, signal: AbortSignal): Promise<UsageReading | null> {
  const file = join(process.env.XDG_DATA_HOME || join(home, ".local", "share"), "opencode", "auth.json");
  try {
    const auth = object(JSON.parse(await readFile(file, { encoding: "utf8", signal })));
    const go = object(auth["opencode-go"]);
    if (go.type === "api" && typeof go.key === "string" && go.key) return goUsage(go.key, signal);
    const api = Object.values(auth).some((entry) => object(entry).type === "api");
    return api ? { windows: [], billing: "api" } : { windows: [] };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { windows: [] } : null;
  }
}
