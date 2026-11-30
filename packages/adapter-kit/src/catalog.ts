import type { Capabilities } from "@ion/schema";
import { backoff, type Random } from "./backoff.js";

export type Model = { id: string; label: string };
export type Catalog = { models: Model[]; defaultModel: string | null };
/** A live list as read from the agent, and when (ms since the epoch). */
export type SavedCatalog = Catalog & { at: number };
/** Where an agent's last live list is kept between ion's starts (the daemon's data folder): the adapter does no I/O. */
export type CatalogStore = { read(): SavedCatalog | null; write(c: SavedCatalog): void };
/** A catalog as read: live (`at`: when it was read) or the built-in fallback. */
export type CatalogRead = Catalog & { live: boolean; at?: number };
/** The catalog's reader, and a read of the agent now (true when it answered; a failure keeps the last list). */
export type CatalogReader = (() => Promise<CatalogRead>) & { refresh(): Promise<boolean> };

/** How old a list may get before a read refreshes it in the background: in memory only, 10 minutes; kept, a day. */
const TTL_MS = 10 * 60_000;
const KEPT_TTL_MS = 24 * 60 * 60_000;
/** After a failed load: a minute, doubling (with jitter) while it keeps failing, 30 minutes at most. */
const RETRY_MS = 60_000;
const RETRY_CAP_MS = 30 * 60_000;
const TIMEOUT_MS = 10_000;

type CatalogOpts = {
  fallback: Catalog;
  timeoutMs?: number;
  now?: () => number;
  saved?: CatalogStore;
  random?: Random;
};

/**
 * A harness's model list, read from the harness itself. Every read answers at once from the last live list (stale
 * while it's read again in the background: older than 10 minutes, or a day when it's kept in `saved`); only when no
 * live list was ever read does a read wait on the harness. A load that fails or takes longer than 10 s keeps the last
 * live list; with none, it gives the fallback (`live: false`) (the user, 2026-11-29: after a restart the picker waited
 * on a fresh Claude Code, then showed the built-in list without Fable). Either way the next load waits a minute,
 * doubling with jitter while loads keep failing, 30 minutes at most (the user, 2026-11-30: bounded retries with
 * backoff and jitter); `refresh()`, asked for, goes at once.
 */
export function cachedCatalog(
  load: (signal: AbortSignal) => Promise<Catalog>,
  o: CatalogOpts,
): CatalogReader {
  const now = o.now ?? Date.now;
  const ttl = o.saved ? KEPT_TTL_MS : TTL_MS;
  // Read from `saved` until there is one (a store whose folder isn't set yet has none).
  let last: SavedCatalog | null = null;
  const retry = retryGate(o, now);
  let pending: Promise<boolean> | null = null;
  const lastGood = (): SavedCatalog | null => {
    last ??= readSaved(o.saved);
    return last;
  };
  const fetchOnce = async (): Promise<boolean> => {
    try {
      const value = await withTimeout(load, o.timeoutMs ?? TIMEOUT_MS);
      last = { models: value.models, defaultModel: value.defaultModel, at: now() };
      writeSaved(o.saved, last);
      retry.succeeded();
      return true;
    } catch {
      lastGood();
      retry.failed();
      return false;
    } finally {
      pending = null;
    }
  };
  const refresh = (): Promise<boolean> => {
    pending ??= fetchOnce();
    return pending;
  };
  const answer = (l: SavedCatalog | null): CatalogRead =>
    l
      ? { models: l.models, defaultModel: l.defaultModel, live: true, at: l.at }
      : { ...o.fallback, live: false };
  const read = async (): Promise<CatalogRead> => {
    const l = lastGood();
    if (l) {
      if (now() - l.at >= ttl && retry.ready()) void refresh();
      return answer(l);
    }
    if (retry.ready()) await refresh();
    return answer(lastGood());
  };
  return Object.assign(read, { refresh });
}

/** When a failed load may be tried again. */
const retryGate = (o: CatalogOpts, now: () => number) =>
  backoff({ baseMs: RETRY_MS, capMs: RETRY_CAP_MS, now, ...(o.random ? { random: o.random } : {}) });

/** `load`, told to stop and given up on after `ms` (a harness process must not be left running). */
async function withTimeout(load: (signal: AbortSignal) => Promise<Catalog>, ms: number): Promise<Catalog> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const abort = new AbortController();
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new Error("timed out"));
    }, ms);
  });
  try {
    return await Promise.race([load(abort.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The kept list, if any (one that can't be read is none: the agent is asked). */
function readSaved(saved: CatalogStore | undefined): SavedCatalog | null {
  try {
    const c = saved?.read() ?? null;
    return c && Array.isArray(c.models) && c.models.length > 0 && typeof c.at === "number" ? c : null;
  } catch {
    return null;
  }
}

/** Keeps the list; one that can't be written is still used now. An empty list isn't kept (nothing to pick from). */
function writeSaved(saved: CatalogStore | undefined, c: SavedCatalog): void {
  if (!c.models.length) return;
  try {
    saved?.write(c);
  } catch {
    // kept in memory only
  }
}

/** A harness's capabilities: its fixed ones, plus its model list from the catalog (and how old a live one is). */
export function capabilitiesWith(
  base: Omit<Capabilities, "models" | "defaultModel" | "modelsLive" | "modelsAt">,
  catalog: () => Promise<CatalogRead>,
): () => Promise<Capabilities> {
  return async () => {
    const { live, at, ...c } = await catalog();
    return { ...base, ...c, modelsLive: live, ...(at !== undefined ? { modelsAt: at } : {}) };
  };
}
