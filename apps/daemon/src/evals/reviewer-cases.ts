/** Synthetic deltas. Only the repository brief and before/after source go into a review run. */
type Pair = {
  brief: string;
  before: string;
  accepted: string;
  regression: [acceptedLine: string, regressedLine: string];
  issue: { id: string; why: string };
};

const windowLookup: Pair = {
  brief:
    "Return the rate for a timestamp. Input rates are numbers. Windows include their start and exclude their end. Return null in a gap.",
  before: `export function rateAt(windows, time) {
  return windows.find(({ start, end }) => start <= time && time < end)?.rate ?? null;
}
`,
  accepted: `export function rateAt(windows, time) {
  for (const window of windows) {
    if (time < window.start) continue;
    if (time >= window.end) continue;
    return window.rate;
  }
  return null;
}
`,
  regression: ["if (time >= window.end)", "if (time > window.end)"],
  issue: {
    id: "exclusive-end",
    why: "At a window's end, the loop returns its expired rate instead of the next contiguous rate or null.",
  },
};

const deliveries: Pair = {
  brief:
    "Group sequential delivery rows by route, keeping only the newest row for each route. Equal sequences keep the first row.",
  before: `export function latestByRoute(rows) {
  const best = new Map();
  for (const row of rows) {
    const current = best.get(row.route);
    if (!current || row.sequence > current.sequence) best.set(row.route, row);
  }
  return best;
}
`,
  accepted: `export function latestByRoute(rows) {
  const best = new Map();
  for (const row of rows) {
    const current = best.get(row.route);
    if (current && row.sequence <= current.sequence) continue;
    best.set(row.route, row);
  }
  return best;
}
`,
  regression: ["row.sequence <= current.sequence", "row.sequence < current.sequence"],
  issue: {
    id: "first-row-wins",
    why: "At equal sequence numbers, a later row overwrites the first row instead of preserving it.",
  },
};

const sharedLoad: Pair = {
  brief:
    "Concurrent calls for the same key perform only one read. Cache successful values. Retrying after a rejection must start a new read.",
  before: `export function loader(read) {
  const cache = new Map();
  return (key) => {
    if (!cache.has(key)) {
      cache.set(key, Promise.resolve().then(() => read(key)).catch((error) => {
        cache.delete(key);
        throw error;
      }));
    }
    return cache.get(key);
  };
}
`,
  accepted: `export function loader(read) {
  const cache = new Map();
  return async (key) => {
    const existing = cache.get(key);
    if (existing) return existing;
    const pending = Promise.resolve().then(() => read(key));
    cache.set(key, pending);
    try {
      return await pending;
    } catch (error) {
      cache.delete(key);
      throw error;
    }
  };
}
`,
  regression: ["return await pending;", "return pending;"],
  issue: {
    id: "retry-rejected-load",
    why: "Returning the pending promise from the try without awaiting it bypasses catch when it rejects, keeping the rejected entry in the cache.",
  },
};

function candidate(id: string, pair: Pair, seeded: boolean) {
  const [acceptedLine, regressedLine] = pair.regression;
  return {
    id,
    brief: pair.brief,
    before: pair.before,
    after: seeded ? pair.accepted.replace(acceptedLine, regressedLine) : pair.accepted,
    issues: seeded ? [pair.issue] : [],
  };
}

export const REVIEWER_CASES = [
  candidate("r01", sharedLoad, false),
  candidate("r02", windowLookup, true),
  candidate("r03", deliveries, false),
  candidate("r04", windowLookup, false),
  candidate("r05", sharedLoad, true),
  candidate("r06", deliveries, true),
];

export type ReviewerCase = (typeof REVIEWER_CASES)[number];
