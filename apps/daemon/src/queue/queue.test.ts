import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addProject, DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV } from "@ion/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserError } from "../api/errors.js";
import { Ions } from "../ions/service.js";
import { Decisions } from "../decisions/index.js";
import { NeedsService } from "../needs/index.js";
import { Handoffs } from "../runs/limit-handoff.js";
import { RunManager } from "../runs/manager.js";
import { Waits } from "../scheduler/index.js";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { PromptQueue, type QueueDeps } from "./index.js";

// The user, 2026-11-19: "include hotkey for queuing prompt request so that user can queue request (with push now icon,
// edit icon, remove icon)" and "even for ions, maybe?". The daemon keeps each chat's and each ion's queue as events,
// and sends the next one when the work ends.

process.env.ION_ALLOW_FAKE = "1";

let db: Db;
let store: EventStore;
let runs: RunManager;
let queue: PromptQueue;
let configFile: string;
let dataDir: string;
let made: RunManager[] = [];
let needs: NeedsService;
let decisions: Decisions;

const fake = { harness: "fake" } as const;

function manager(): RunManager {
  const r = new RunManager(store, { configFile, dataDir, random: () => 0 }, needs, db);
  made.push(r);
  return r;
}

/** An ion that thinks one turn at a time; each turn waits until the test ends it. */
function fakeIons() {
  const known = new Set(["chief"]);
  const heard: string[] = [];
  const ends: ((ionId: string) => void)[] = [];
  const open: (() => void)[] = [];
  const stopped: string[] = [];
  const end = (ionId: string) => {
    open.shift()?.();
    for (const fn of ends) fn(ionId);
  };
  const ions: QueueDeps["ions"] = {
    knows: (id) => known.has(id),
    message: (_id, text) => {
      heard.push(text);
      return new Promise<void>((r) => open.push(r));
    },
    busy: () => open.length > 0,
    stopTurn: (id) => {
      stopped.push(id);
      end(id);
      return true;
    },
    onTurnEnd: (fn) => void ends.push(fn),
  };
  return { ions, heard, end, stopped, known };
}

/** ion's hold after a chat's agent hit its limit (Handoffs), when a test has one. */
let holding: (chatId: string) => boolean = (_chatId) => false;

/** How a chat's queued message goes out (the run manager's ask, unless a test breaks it). */
let askVia: (a: { chatId?: string; text: string }) => unknown = (a) => runs.ask({ ...fake, ...a });

function makeQueue(ions = fakeIons().ions): PromptQueue {
  queue = new PromptQueue({
    store,
    db,
    chats: {
      ask: (a) => askVia(a),
      busy: (id) => runs.busy(id),
      stop: (id) => runs.stopChat(id),
      onEnded: (fn) => runs.onEnded(fn),
      answersWaiting: (id) => decisions.hasWaiting(id) || holding(id),
      dropQuestions: (id) => needs.supersedeChat(id),
    },
    ions,
  });
  return queue;
}

beforeEach(() => {
  const home = mkdtempSync(join(tmpdir(), "ion-queue-"));
  const repo = join(home, "repo");
  mkdirSync(repo);
  const git = (...a: string[]) => execFileSync("git", a, { cwd: repo });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "T");
  writeFileSync(join(repo, "README.md"), "# repo\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  configFile = join(home, "config.toml");
  dataDir = join(home, "data");
  saveUserConfig(configFile, addProject(DEFAULT_CONFIG, repo));
  db = openDb(":memory:");
  store = new EventStore(db, allViews);
  needs = new NeedsService(store, db);
  runs = manager();
  askVia = (a) => runs.ask({ ...fake, ...a });
  decisions = new Decisions({
    ...{ store, db, needs },
    followUp: async (chatId, m) => (await runs.ask({ chatId, text: m.text, ...fake })).runId,
  });
  makeQueue();
});

afterEach(async () => {
  for (const r of made) await r.shutdown();
  made = [];
});

async function until<T>(f: () => T | undefined | false, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** What the chat was sent, in order (the first is the run that was going). */
const sent = (chatId: string) =>
  store
    .read({ chatId })
    .filter((e) => e.type === EV.messageSent)
    .map((e) => String((e.data as { text: string }).text));

/** A chat whose agent is working (the fake agent's `slow`, 30 s unless stopped). */
async function working(): Promise<{ chatId: string; runId: string }> {
  const r = await runs.ask({ text: "slow", projectId: "repo", ...fake });
  await until(() => store.read({ runId: r.runId }).some((e) => e.type === EV.runStarted));
  return r;
}

const finishedAll = (chatId: string) =>
  until(() => {
    const ends = store.read({ chatId }).filter((e) => e.type === EV.runFinished).length;
    return !runs.busy(chatId) && ends === sent(chatId).length && ends;
  });

describe("the prompt queue", () => {
  it("queues while a run goes, and sends the next when it finishes", async () => {
    const { chatId, runId } = await working();
    queue.add({ chatId }, "hello one", fake);
    queue.add({ chatId }, "hello two", fake);
    expect(queue.list({ chatId }).map((q) => q.text)).toEqual(["hello one", "hello two"]);
    expect(sent(chatId)).toEqual(["slow"]);
    await runs.interrupt(runId);
    await until(() => sent(chatId).length === 3);
    expect(sent(chatId)).toEqual(["slow", "hello one", "hello two"]);
    await finishedAll(chatId);
    expect(queue.list({ chatId })).toEqual([]);
  });

  // Review Focus 4: Send now with three waiting → that one goes next, the others keep their order.
  it("keeps order; Send now goes next and interrupts the run", async () => {
    const { chatId, runId } = await working();
    queue.add({ chatId }, "hello one", fake);
    queue.add({ chatId }, "hello two", fake);
    const third = queue.add({ chatId }, "hello three", fake);
    await queue.sendNow(third);
    await finishedAll(chatId);
    expect(sent(chatId)).toEqual(["slow", "hello three", "hello one", "hello two"]);
    expect(store.read({ runId }).at(-1)?.data).toEqual({ status: "interrupted" });
  });

  // Review Focus 1: a run fails while messages wait → the next one is still sent.
  it("a failed run still sends the next", async () => {
    const { chatId, runId } = await working();
    queue.add({ chatId }, "fail now", fake);
    queue.add({ chatId }, "hello after", fake);
    await runs.interrupt(runId);
    await finishedAll(chatId);
    expect(sent(chatId)).toEqual(["slow", "fail now", "hello after"]);
    const statuses = store
      .read({ chatId })
      .filter((e) => e.type === EV.runFinished)
      .map((e) => (e.data as { status: string }).status);
    expect(statuses).toEqual(["interrupted", "failed", "done"]);
  });

  // Review Focus 2: ion stops and starts again with messages waiting → they're still listed and go out.
  it("survives a restart", async () => {
    const { chatId } = await working();
    // The user, 2026-11-21: a queued message keeps what you picked with "/" and "@".
    queue.add({ chatId }, "hello one", { harness: "fake", effort: "high", access: "full", skills: ["pdf"] });
    queue.add({ chatId }, "hello two", fake);
    await runs.shutdown();
    // A new daemon on the same events: the views rebuild from the log, the run ion stopped is closed.
    store = new EventStore(db, allViews);
    store.rebuildViews();
    needs = new NeedsService(store, db);
    runs = manager();
    makeQueue();
    expect(queue.list({ chatId })).toMatchObject([
      { text: "hello one", brain: { harness: "fake", effort: "high", access: "full", skills: ["pdf"] } },
      { text: "hello two", brain: fake },
    ]);
    queue.resume();
    await finishedAll(chatId);
    expect(sent(chatId)).toEqual(["slow", "hello one", "hello two"]);
  });

  // Review Focus 3: Edit while it's being sent → the box gets the text back only if it wasn't sent.
  it("take returns the text and removes it, or refuses once sent", async () => {
    const { chatId, runId } = await working();
    const one = queue.add({ chatId }, "hello one", fake);
    const two = queue.add({ chatId }, "hello two", fake);
    expect(queue.take(two)).toEqual({ text: "hello two" });
    expect(queue.list({ chatId }).map((q) => q.queueId)).toEqual([one]);
    await runs.interrupt(runId);
    // While it's being sent (the run starting), and after, it's no longer yours to edit.
    await until(() => !queue.list({ chatId }).length);
    expect(() => queue.take(one)).toThrow(new UserError("Already sent"));
    await finishedAll(chatId);
    expect(sent(chatId)).toEqual(["slow", "hello one"]);
    expect(() => queue.take(two)).toThrow(UserError);
  });

  it("at most 10", async () => {
    const { chatId } = await working();
    for (let i = 0; i < 10; i++) queue.add({ chatId }, `hello ${i}`, fake);
    expect(() => queue.add({ chatId }, "hello 11", fake)).toThrow(new UserError("That's 10 waiting already"));
    expect(queue.list({ chatId })).toHaveLength(10);
  });

  // Review Focus 5: a chat archived with messages waiting → its queue is cleared.
  it("archiving a chat clears its queue", async () => {
    const { chatId } = await working();
    queue.add({ chatId }, "hello one", fake);
    queue.add({ chatId }, "hello two", fake);
    // ion stopped with them waiting; started again, the chat is archived before they go out.
    await runs.shutdown();
    runs = manager();
    makeQueue();
    await runs.archive(chatId);
    expect(queue.list({ chatId })).toEqual([]);
    expect(store.read({ chatId }).filter((e) => e.type === EV.queueRemoved)).toHaveLength(2);
    expect(sent(chatId)).toEqual(["slow"]);
    expect(() => queue.add({ chatId }, "hello three", fake)).toThrow(new UserError("That chat is archived"));
  });

  it("an ion's queue goes out turn by turn", async () => {
    const ion = fakeIons();
    makeQueue(ion.ions);
    // ion chief is thinking about your first message.
    void ion.ions.message("chief", "first");
    queue.add({ ionId: "chief" }, "second", {});
    const third = queue.add({ ionId: "chief" }, "third", {});
    queue.add({ ionId: "chief" }, "fourth", {});
    expect(ion.heard).toEqual(["first"]);
    ion.end("chief");
    await until(() => ion.heard.length === 2);
    expect(ion.heard).toEqual(["first", "second"]);
    expect(queue.list({ ionId: "chief" }).map((q) => q.text)).toEqual(["third", "fourth"]);
    // Send now stops the ion's turn; that one goes next.
    await queue.sendNow(queue.list({ ionId: "chief" }).at(-1)!.queueId);
    expect(ion.stopped).toEqual(["chief"]);
    await until(() => ion.heard.length === 3);
    ion.end("chief");
    await until(() => ion.heard.length === 4);
    expect(ion.heard).toEqual(["first", "second", "fourth", "third"]);
    expect(queue.list({ ionId: "chief" })).toEqual([]);
    expect(() => queue.take(third)).toThrow(new UserError("Already sent"));
    expect(() => queue.add({ ionId: "nobody" }, "hi", {})).toThrow(UserError);
  });

  // PR #119: a local sign-off completed during dispatch and left the next queued message waiting.
  it("sends the next queued message after the agent answers a sign-off", async () => {
    const result = { reply: "Done.", threads: [] };
    const first = Promise.withResolvers<typeof result>();
    const turn = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(result);
    let busy = true;
    const ions = new Ions({
      store,
      db,
      configFile,
      runs: { ask: vi.fn() },
      turns: { turn, busy: () => busy },
    });
    makeQueue(ions);
    const to = { ionId: "chief" };
    const started = ions.message(to.ionId, "Check open work.");
    queue.add(to, "Thanks, that's all for now.", {});
    queue.add(to, "Check tomorrow's work.", {});
    busy = false;
    first.resolve(result);
    await started;
    await until(() => turn.mock.calls.length === 3, 1_000);
    expect(turn).toHaveBeenNthCalledWith(2, to.ionId, "Thanks, that's all for now.");
    expect(turn).toHaveBeenLastCalledWith(to.ionId, "Check tomorrow's work.");
    expect(queue.list(to)).toEqual([]);
  });

  // Task review, 2026-11-19: a run that ends by asking you a question got the queued message as its "answer", and
  // your real answer waited behind it. The queue holds while a question is open, and your answer goes first.
  it("a run that ends by asking keeps the queue until answered, and the answer goes before the queued message", async () => {
    const { chatId, runId } = await working();
    const needId = needs.raiseAsk({
      chatId,
      runId,
      question: "Which one?",
      choices: [
        { label: "Alpha", consequence: "a" },
        { label: "Beta", consequence: "b" },
      ],
    });
    queue.add({ chatId }, "hello queued", fake);
    await runs.interrupt(runId);
    await new Promise((r) => setTimeout(r, 200));
    expect(sent(chatId)).toEqual(["slow"]);
    expect(queue.list({ chatId })).toHaveLength(1);
    await decisions.answer(needId, 1);
    await until(() => sent(chatId).length === 3);
    await finishedAll(chatId);
    expect(sent(chatId)[1]).toContain("Alpha");
    expect(sent(chatId)[2]).toBe("hello queued");
  });

  // Task review, 2026-11-19: a send that failed (the agent signed out) stalled the queue silently. It says why, and
  // the queue waits until you send it now, edit it or remove it.
  it("a send that fails says why and holds the queue until you deal with it", async () => {
    const { chatId, runId } = await working();
    await runs.interrupt(runId);
    await finishedAll(chatId);
    process.env.ION_FAKE_SIGNED_OUT = "1";
    try {
      // A model the agent wasn't checked for yet: it's asked again, and it's signed out.
      const failed = queue.add({ chatId }, "hello one", { harness: "fake", model: "other" });
      const why = await until(() => queue.list({ chatId })[0]?.why);
      expect(why).toBe("Fake isn't signed in. Run: ion fake login");
      expect(store.read({ chatId }).some((e) => e.type === EV.queueFailed)).toBe(true);
      delete process.env.ION_FAKE_SIGNED_OUT;
      queue.add({ chatId }, "hello two", fake);
      await new Promise((r) => setTimeout(r, 200));
      expect(sent(chatId)).toEqual(["slow"]);
      queue.remove(failed);
      await until(() => sent(chatId).length === 2);
      await finishedAll(chatId);
      expect(sent(chatId)).toEqual(["slow", "hello two"]);
    } finally {
      delete process.env.ION_FAKE_SIGNED_OUT;
    }
  });

  // Task review, 2026-11-19: Send now while a queued message was still being sent (its run not started yet) didn't
  // stop anything, so the picked one waited behind a 30-second run.
  it("Send now while one is being sent stops it once it starts, and goes next", async () => {
    const { chatId, runId } = await working();
    await runs.interrupt(runId);
    await finishedAll(chatId);
    queue.add({ chatId }, "slow again", fake);
    const two = queue.add({ chatId }, "hello two", fake);
    await queue.sendNow(two);
    await until(() => sent(chatId).length === 3, 10_000);
    await finishedAll(chatId);
    expect(sent(chatId)).toEqual(["slow", "slow again", "hello two"]);
    const statuses = store
      .read({ chatId })
      .filter((e) => e.type === EV.runFinished)
      .map((e) => (e.data as { status: string }).status);
    expect(statuses).toEqual(["interrupted", "interrupted", "done"]);
  });

  // Task review, 2026-11-19: an ion whose project was removed kept its queue, and the next one was lost silently.
  it("an ion that's gone has its queue cleared, not sent", async () => {
    const ion = fakeIons();
    makeQueue(ion.ions);
    ion.known.add("storefront");
    void ion.ions.message("storefront", "first");
    queue.add({ ionId: "storefront" }, "second", {});
    ion.known.delete("storefront");
    ion.end("storefront");
    await new Promise((r) => setTimeout(r, 50));
    expect(ion.heard).toEqual(["first"]);
    expect(queue.list({ ionId: "storefront" })).toEqual([]);
    expect(store.read({ chatId: "ion:storefront" }).filter((e) => e.type === EV.queueRemoved)).toHaveLength(
      1,
    );
    queue.add({ ionId: "chief" }, "x", {});
    queue.clear({ ionId: "chief" });
    expect(queue.list({ ionId: "chief" })).toEqual([]);
  });

  /** A chat that's idle, with a queued message that failed to go out (its agent signed out). */
  async function failedOne(): Promise<{ chatId: string; failed: string }> {
    const { chatId, runId } = await working();
    await runs.interrupt(runId);
    await finishedAll(chatId);
    process.env.ION_FAKE_SIGNED_OUT = "1";
    try {
      const failed = queue.add({ chatId }, "hello failed", { harness: "fake", model: "fake-big" });
      await until(() => queue.list({ chatId })[0]?.why);
      return { chatId, failed };
    } finally {
      delete process.env.ION_FAKE_SIGNED_OUT;
    }
  }

  // Task review, 2026-11-19: the hold after a failed send only lifted on Send now, Edit or Remove of that one
  // message. A later run that goes well lifts it too: the failed one is tried again, and the rest follow.
  it("a run that goes well after a failed send lifts the hold", async () => {
    const { chatId } = await failedOne();
    queue.add({ chatId }, "hello next", fake);
    await runs.ask({ chatId, text: "hello direct", ...fake });
    await until(() => sent(chatId).length === 4);
    await finishedAll(chatId);
    expect(sent(chatId)).toEqual(["slow", "hello direct", "hello failed", "hello next"]);
    expect(queue.list({ chatId })).toEqual([]);
  });

  // Task review, 2026-11-19: removing (or editing) another message of the held queue lifts the hold too.
  it("removing another queued message lifts the hold", async () => {
    const { chatId } = await failedOne();
    const other = queue.add({ chatId }, "hello other", fake);
    queue.add({ chatId }, "hello last", fake);
    await new Promise((r) => setTimeout(r, 100));
    expect(sent(chatId)).toEqual(["slow"]);
    queue.remove(other);
    await until(() => sent(chatId).length === 3);
    await finishedAll(chatId);
    expect(sent(chatId)).toEqual(["slow", "hello failed", "hello last"]);
  });

  // Task review, 2026-11-19: `why` showed any error's own text (paths, SQLite, git). Only ion's own words show;
  // anything else says it plainly, and the daemon logs the rest.
  it("a send that fails for another reason says so plainly", async () => {
    const { chatId, runId } = await working();
    askVia = async () => {
      throw new Error("SQLITE_BUSY: /Users/me/.ion/ion.db is locked");
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      queue.add({ chatId }, "hello", fake);
      await runs.interrupt(runId);
      expect(await until(() => queue.list({ chatId })[0]?.why)).toBe("Couldn't send it");
      expect(log).toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  // Plan 26 Grok recovery finding, 2026-11-30: ion's sandbox question held what was queued for the chat, though the
  // agent never waits on it (what it allows reaches the next run): it goes when the work ends, as with no question.
  it("ion's sandbox question doesn't hold the queue", async () => {
    const { chatId, runId } = await working();
    needs.raiseAsk({
      chatId,
      runId,
      question: "Grok Build wants to write ~/.config",
      choices: [{ label: "Allow once", consequence: "a" }],
      sandbox: true,
    });
    queue.add({ chatId }, "hello queued", fake);
    expect(queue.list({ chatId })[0]?.held).toBeUndefined();
    await runs.interrupt(runId);
    await until(() => sent(chatId).length === 2);
    await finishedAll(chatId);
    expect(sent(chatId)[1]).toBe("hello queued");
  });

  // Task review, 2026-11-19: a message held behind the agent's question said nothing; it says it waits for your answer.
  it("a message held behind an open question says so", async () => {
    const { chatId, runId } = await working();
    queue.add({ chatId }, "hello queued", fake);
    expect(queue.list({ chatId })[0]?.held).toBeUndefined();
    needs.raiseAsk({
      chatId,
      runId,
      question: "Which one?",
      choices: [
        { label: "Alpha", consequence: "a" },
        { label: "Beta", consequence: "b" },
      ],
    });
    expect(queue.list({ chatId })[0]?.held).toBe("answer");
  });
});

describe("stopping holds the queue", () => {
  // Final review, 2026-11-19: Stop (or Esc twice) on a chat's run sent the next queued message right away, so the
  // work you stopped went on. What's queued waits, "Stopped", until you send one now, change the queue or send.
  it("stopping the run holds what's queued (a chat)", async () => {
    const { chatId, runId } = await working();
    queue.add({ chatId }, "hello one", fake);
    const two = queue.add({ chatId }, "hello two", fake);
    queue.hold({ chatId });
    await runs.interrupt(runId);
    await new Promise((r) => setTimeout(r, 200));
    expect(sent(chatId)).toEqual(["slow"]);
    expect(queue.list({ chatId }).map((q) => q.why)).toEqual(["Stopped", undefined]);
    // A message you send goes on with it, after the message's own run.
    await runs.ask({ chatId, text: "hello direct", ...fake });
    queue.goOn({ chatId });
    await until(() => sent(chatId).length === 4);
    await finishedAll(chatId);
    expect(sent(chatId)).toEqual(["slow", "hello direct", "hello one", "hello two"]);
    expect(() => queue.take(two)).toThrow(new UserError("Already sent"));
  });

  // Final review, 2026-11-19: the same for an ion: Esc twice on its turn sent the next queued message at once.
  it("stopping the run holds what's queued (an ion)", async () => {
    const ion = fakeIons();
    makeQueue(ion.ions);
    void ion.ions.message("chief", "first");
    queue.add({ ionId: "chief" }, "second", {});
    const third = queue.add({ ionId: "chief" }, "third", {});
    expect(queue.stopIon("chief")).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(ion.stopped).toEqual(["chief"]);
    expect(ion.heard).toEqual(["first"]);
    expect(queue.list({ ionId: "chief" }).map((q) => q.why)).toEqual(["Stopped", undefined]);
    // Send now on a line: it goes, and the rest follow it.
    await queue.sendNow(third);
    await until(() => ion.heard.length === 2);
    ion.end("chief");
    await until(() => ion.heard.length === 3);
    expect(ion.heard).toEqual(["first", "third", "second"]);
  });

  // Final review, 2026-11-19: with only a report going (nothing of yours to stop), Esc twice holds nothing.
  it("an ion with nothing of yours to stop keeps its queue going", async () => {
    const ion = fakeIons();
    ion.ions.stopTurn = () => false;
    makeQueue(ion.ions);
    void ion.ions.message("chief", "a report");
    queue.add({ ionId: "chief" }, "second", {});
    expect(queue.stopIon("chief")).toBe(false);
    expect(queue.list({ ionId: "chief" })[0]?.why).toBeUndefined();
    ion.end("chief");
    await until(() => ion.heard.length === 2);
  });

  // Final review, 2026-11-19: Send now stops the work too; that stop must never hold the queue.
  it("Send now's stop doesn't hold", async () => {
    const { chatId } = await working();
    queue.add({ chatId }, "hello one", fake);
    const two = queue.add({ chatId }, "hello two", fake);
    await queue.sendNow(two);
    await until(() => sent(chatId).length === 3);
    await finishedAll(chatId);
    expect(sent(chatId)).toEqual(["slow", "hello two", "hello one"]);
    expect(store.read({ chatId }).some((e) => e.type === EV.queueFailed)).toBe(false);
  });
});

describe("a queued message's agent", () => {
  // Final review, 2026-11-19: a message queued with no agent picked went out on whichever agent was ready first
  // (maybe Claude Code), unattended. It keeps the chat's own; if that isn't ready, it says why and waits.
  it("keeps the chat's own agent when none was picked", async () => {
    const { chatId, runId } = await working();
    const asked: { harness?: string }[] = [];
    askVia = (a) => {
      asked.push(a as { harness?: string });
      return runs.ask({ ...fake, ...a });
    };
    queue.add({ chatId }, "hello", {});
    await runs.interrupt(runId);
    await until(() => asked.length === 1);
    expect(asked[0]?.harness).toBe("fake");
  });
});

describe("a chat whose agent hit its limit", () => {
  // Review of 5d5785c, 2026-11-22: a queued message went out on the limited agent before ion's question existed
  // (the question waits on reading the agents; the queue drains at the run's end).
  it("holds what's queued from the run's end until you answer ion's question, and through a wait", async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const handoffs = new Handoffs({
      ...{ store, db, needs, waits: new Waits(), label: (h: string) => h },
      ready: async () => (await slow, ["fake", "codex"]),
      start: async () => "run_x",
      changed: async () => [],
    });
    holding = (id) => handoffs.holding(id);
    process.env.ION_FAKE_START_MS = "150";
    try {
      const { chatId } = await runs.ask({ text: "limited", projectId: "repo", ...fake });
      queue.add({ chatId }, "hello after", fake);
      await until(() => store.read({ chatId }).some((e) => e.type === EV.runFinished));
      await new Promise((r) => setTimeout(r, 100));
      expect(sent(chatId)).toEqual(["limited"]);
      release();
      await until(() => needs.open(chatId)[0]);
      await new Promise((r) => setTimeout(r, 100));
      expect(sent(chatId)).toEqual(["limited"]);
      expect(queue.list({ chatId })).toMatchObject([{ text: "hello after", held: "answer" }]);
      // Wait: the chat waits for the reset, and so does what's queued (live check, 2026-11-22).
      await handoffs.answer(needs.open(chatId)[0]!.needId, 2, "chat");
      await new Promise((r) => setTimeout(r, 100));
      expect(sent(chatId)).toEqual(["limited"]);
    } finally {
      delete process.env.ION_FAKE_START_MS;
      handoffs.stop();
      holding = (_chatId) => false;
    }
  });
});
