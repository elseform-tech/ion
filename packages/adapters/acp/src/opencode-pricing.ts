import { execFile } from "node:child_process";
import { agentEnv, type Model } from "@ion/adapter-kit";
import type { Billing, TokenPrice } from "@ion/schema";

/**
 * How a model bills, from `opencode models <provider> --verbose` (opencode 1.18.8: each model's id line, then its JSON
 * with `cost.input` and `cost.output` per million tokens): free when opencode prices it at 0, else undefined (a Go
 * plan's model and a provider key's both list a price; ion can't tell which bills).
 */
export function opencodeModelPrice(listing: string, model: string): TokenPrice | undefined {
  const at = listing.split("\n").indexOf(model);
  if (at < 0) return undefined;
  const rest = listing.split("\n").slice(at + 1);
  const end = rest.findIndex((l) => l === "}");
  try {
    const cost = (
      JSON.parse(rest.slice(0, end + 1).join("\n")) as { cost?: { input?: unknown; output?: unknown } }
    ).cost;
    const input = cost?.input;
    const output = cost?.output;
    if (!isPrice(input) || !isPrice(output)) return undefined;
    return { input, output, ...(model.startsWith("opencode-go/") ? { allowance: true } : {}) };
  } catch {
    return undefined;
  }
}

const isPrice = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

export function opencodeBilling(listing: string, model: string): Billing | undefined {
  const cost = opencodeModelPrice(listing, model);
  return cost?.input === 0 && cost.output === 0 ? "free" : undefined;
}

/**
 * How these models bill together: free only when opencode prices every one at 0 (re-review, 2026-11-22: a paid model
 * ion ran beside a free default isn't free); undefined otherwise, or with none.
 */
export async function opencodeModelsBilling(
  models: string[],
  listing: (provider: string) => Promise<string>,
): Promise<Billing | undefined> {
  const distinct = [...new Set(models)];
  if (!distinct.length) return undefined;
  const lists = new Map<string, Promise<string>>();
  for (const m of distinct) {
    const provider = m.split("/")[0]!;
    if (!lists.has(provider))
      lists.set(
        provider,
        listing(provider).catch(() => ""),
      );
  }
  const each = await Promise.all(
    distinct.map(async (m) => opencodeBilling(await lists.get(m.split("/")[0]!)!, m)),
  );
  return each.every((b) => b === "free") ? "free" : undefined;
}

/** A provider's models as opencode lists them (`opencode models <provider> --verbose`); "" when it doesn't say in 10 s. */
export function opencodeListing(bin: string, provider: string): Promise<string> {
  return new Promise((resolve) =>
    execFile(
      bin,
      ["models", provider, "--verbose"],
      { timeout: 10_000, env: agentEnv(), maxBuffer: 8 << 20 },
      (e, out) => resolve(e ? "" : String(out)),
    ),
  );
}

/** Add prices to an already read model catalog, with one CLI listing per provider. */
export async function opencodePrices(bin: string, models: Model[]): Promise<Model[]> {
  const lists = new Map<string, Promise<string>>();
  return Promise.all(
    models.map(async (m) => {
      const provider = m.id.split("/")[0]!;
      if (!lists.has(provider)) lists.set(provider, opencodeListing(bin, provider));
      const price = opencodeModelPrice(await lists.get(provider)!, m.id);
      return price ? { ...m, price } : m;
    }),
  );
}
