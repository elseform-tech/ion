import type { NewEvent } from "@ion/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { chatsView } from "../views/chats.js";
import { chatList, ionHistory } from "./ion-chat-list.js";
import { searchData } from "./tools.js";
import { whenOf } from "./when.js";

let db: Db;
let store: EventStore;
const NOW = new Date(2026, 10, 30, 15, 0);
const at = (daysAgo: number, hour: number) => new Date(2026, 10, 30 - daysAgo, hour, 0).toISOString();
const put = (ts: string, e: Omit<NewEvent, "origin">) =>
  store.append({ origin: "daemon", ts, ...e } as NewEvent & { ts: string });

/** A chat with runs: each run's agent, how it ended, its error and cost, `daysAgo` at `hour`. */
function chat(
  chatId: string,
  projectId: string,
  title: string,
  runs: { daysAgo: number; hour: number; status: string; harness: string; error?: string; cost?: number }[],
) {
  put(at(runs[0]!.daysAgo, runs[0]!.hour - 1), {
    chatId,
    runId: null,
    type: "chat.created",
    data: { title, projectId },
  });
  runs.forEach((r, i) => {
    const runId = `${chatId}_${i}`;
    const ts = at(r.daysAgo, r.hour);
    put(ts, { chatId, runId, type: "message.sent", data: { text: title } });
    const started = { harness: r.harness, model: "m1", effort: null, authMethod: null };
    put(ts, { chatId, runId, type: "run.started", data: started });
    if (r.error)
      put(ts, { chatId, runId, type: "error", data: { code: "crash", retryable: false, message: r.error } });
    if (r.cost) {
      const usage = { model: "m1", inputTokens: 1, outputTokens: 1, costUsd: r.cost };
      put(ts, { chatId, runId, type: "usage.reported", data: usage });
    }
    if (r.status !== "running") put(ts, { chatId, runId, type: "run.finished", data: { status: r.status } });
  });
}

beforeEach(() => {
  db = openDb(":memory:");
  store = new EventStore(db, allViews);
  chat("c1", "shop", "Speed up the listing images", [
    {
      daysAgo: 1,
      hour: 11,
      status: "failed",
      harness: "opencode",
      error: "listing.test.tsx timed out",
      cost: 0.18,
    },
  ]);
  chat("c2", "pay", "Upgrade the card SDK", [
    { daysAgo: 2, hour: 10, status: "failed", harness: "grok-build", error: "needs Go 1.23", cost: 0.31 },
    { daysAgo: 1, hour: 16, status: "done", harness: "grok-build", cost: 0.55 },
  ]);
  chat("c3", "shop", "Rebuild the carousel", [{ daysAgo: 0, hour: 14, status: "running", harness: "fake" }]);
});

const list = (o: Parameters<typeof chatList>[1] = {}, ids = ["shop", "pay"]) =>
  chatList(
    {
      db,
      ids: (p) => (p ? [p] : ids),
      chats: () => chatsView.list(db),
      now: () => NOW,
    },
    o,
  );

// Plan 26 Task 2 (2026-11-30): "who", "blockers" and "time" took 25–60 calls of search_chats and chat_history, and no
// tool said a chat's agent, its dates or why its run failed. One call now says each chat's state, agent and model,
// dates, runs, error and cost.
describe("chat_list", () => {
  // PR #119 review: 30 newer finished chats hid older active work from the agent status answer.
  it("finds old running work without listing finished chats and signals when to page", () => {
    chat("old", "shop", "Old active investigation", [
      { daysAgo: 31, hour: 10, status: "running", harness: "opencode" },
    ]);
    for (let n = 0; n < 30; n++)
      chat(`finished-${n}`, "shop", `Recent finished task ${n}`, [
        { daysAgo: 0, hour: 13, status: "done", harness: "opencode" },
      ]);
    const scoped = { projectId: "shop" };
    const first = list(scoped);
    expect(first).toContain("offset 30");
    expect(first).not.toContain("Old active investigation");
    expect(list({ ...scoped, offset: 30 })).toContain("Old active investigation");
    const active = list({ ...scoped, runningOnly: true });
    expect(active).toContain("Old active investigation");
    expect(active).toContain("Rebuild the carousel");
    expect(active).not.toContain("Recent finished task");
  });

  it("lists each chat with its state, agent, dates, runs, last error and cost", () => {
    const out = list();
    expect(out).toContain("Now 2026-11-30 15:00 (today).");
    const listing = out.split("\n").find((l) => l.includes("listing images"))!;
    expect(listing).toContain("failed");
    expect(listing).toContain("agent: opencode");
    expect(listing).toContain("started 2026-11-29 11:00 (yesterday)");
    expect(listing).toContain('error "listing.test.tsx timed out"');
    expect(listing).toContain("$0.18");
    const sdk = out.split("\n").find((l) => l.includes("card SDK"))!;
    expect(sdk).toContain("2 runs: failed, then done");
    expect(sdk).toContain("$0.86");
    // A failure that was retried and then done says no error: it's done.
    expect(sdk).not.toContain("error");
    const carousel = out.split("\n").find((l) => l.includes("carousel"))!;
    // PR #119: the agent was omitted from a live answer even though the chat was found.
    expect(carousel).toMatch(/running · agent: \S+, model m1/);
  });

  it("names a chat that asks you as waiting on you", () => {
    put(at(0, 14), {
      chatId: "c3",
      runId: "c3_0",
      type: "need.raised",
      data: { needId: "n1", requestId: "q1", kind: "ask", summary: "Merge?", detail: null, dedupeKey: "k1" },
    });
    expect(
      list()
        .split("\n")
        .find((l) => l.includes("carousel")),
    ).toContain("waiting on you");
  });

  it("keeps to one project, and to the last days when asked", () => {
    expect(list({ projectId: "pay" })).not.toContain("listing");
    const recent = list({ days: 1 });
    expect(recent).toContain("carousel");
    expect(recent).not.toContain("card SDK");
  });

  it("says a time with its day", () => {
    expect(whenOf(at(3, 9), NOW)).toBe("2026-11-27 09:00 (3 days ago)");
  });
});

// Plan 26 Task 2 (2026-11-30): pm-blockers-stuck 0/3 on both agents: "last run failed; the chat records no reason".
// An ion's chat_history now ends with each run: its agent, when, how it ended and a failure's own words.
describe("an ion's chat_history", () => {
  it("ends with each run and a failure's reason", () => {
    const out = ionHistory(db, "c2", { limit: 200, now: NOW });
    expect(out).toContain('you: "Upgrade the card SDK"');
    // An earlier failure's words stay out: it was tried again and is done now.
    expect(out).toContain("run 1 on Grok Build, 2026-11-28 10:00 (2 days ago): failed\n");
    expect(out).toContain("run 2 on Grok Build, 2026-11-29 16:00 (yesterday): done");
  });
});

// Plan 26 Task 2 (2026-11-30): search_chats hits had no date, so "what happened yesterday" couldn't be told from them.
describe("search_chats hits", () => {
  it("say when each message was written", () => {
    const hit = { chatId: "c1", role: "you" as const, text: "kiwi", ts: at(1, 11) };
    const out = searchData([hit]).content[0]!.text;
    expect(out).toContain(`c1 you at ${whenOf(at(1, 11), new Date())}: "kiwi"`);
  });
});

// Commit security review, 2026-11-30: run errors reached ions raw. A link's user and query, a bearer token and the like
// are hidden in chat_list and chat_history, so ions' context and the memory they write never collect them.
describe("a run's error as ions read it", () => {
  it("hides links, bearer tokens and key-like words", () => {
    chat("c9", "shop", "Deploy the shop", [
      {
        ...{ daysAgo: 0, hour: 9, status: "failed", harness: "opencode" },
        error: "fetch https://u:p@host/x?token=abc failed; Authorization: Bearer xyz123 rejected",
      },
    ]);
    for (const out of [list(), ionHistory(db, "c9", { limit: 200, now: NOW })]) {
      expect(out).not.toContain("u:p@");
      expect(out).not.toContain("token=abc");
      expect(out).not.toContain("xyz123");
      expect(out).toContain("rejected");
    }
  });
});
