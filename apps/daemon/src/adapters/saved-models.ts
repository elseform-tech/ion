import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CatalogStore, SavedCatalog } from "@ion/adapter-kit";

/** Where each agent's last live model list is kept: `<data>/models/<agent>.json`. */
export const MODELS_DIR = "models";

/** A kept list as read back: models with an id and a label, a default or null, and when it was read. */
function parsed(text: string): SavedCatalog | null {
  const v = JSON.parse(text) as Partial<SavedCatalog>;
  const models = Array.isArray(v.models)
    ? v.models.filter((m) => typeof m?.id === "string" && m.id && typeof m.label === "string")
    : [];
  if (!models.length || typeof v.at !== "number") return null;
  const defaultModel = typeof v.defaultModel === "string" ? v.defaultModel : null;
  return { models: models.map(savedModel), defaultModel, at: v.at };
}

function savedModel({ id, label, price }: SavedCatalog["models"][number]) {
  if (!price || !Number.isFinite(price.input) || !Number.isFinite(price.output)) return { id, label };
  if (price.input < 0 || price.output < 0) return { id, label };
  const costs = {
    input: price.input,
    output: price.output,
    ...(price.allowance === true ? { allowance: true as const } : {}),
  };
  return { id, label, price: costs };
}

/**
 * An agent's last live model list, kept in ion's data folder (the user, 2026-11-29: after a restart the picker waited
 * on a fresh Claude Code, then showed ion's built-in list). `dir()`: the folder, once the daemon has set it (none yet:
 * nothing is read or kept). Written whole (a temp file renamed), private to you.
 */
export function savedModels(dir: () => string | null, agent: string): CatalogStore {
  const file = () => {
    const d = dir();
    return d ? join(d, `${agent}.json`) : null;
  };
  return {
    read() {
      const f = file();
      if (!f) return null;
      try {
        return parsed(readFileSync(f, "utf8"));
      } catch {
        return null;
      }
    },
    write(c) {
      const f = file();
      if (!f) return;
      mkdirSync(dir()!, { recursive: true, mode: 0o700 });
      const tmp = `${f}.${process.pid}.tmp`;
      rmSync(tmp, { force: true });
      writeFileSync(tmp, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      renameSync(tmp, f);
    },
  };
}
