import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV } from "@ion/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Db, EventStore, openDb } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { allViews } from "../views/index.js";
import { Routines } from "./routines.js";

let db: Db;
let store: EventStore;
let configFile: string;
let start: ReturnType<typeof vi.fn>;

const make = () => new Routines({ db, store, configFile, start });
const advance = (minutes: number) => vi.setSystemTime(new Date(Date.now() + minutes * 60_000));
const failure = {
  id: "inspect",
  name: "Inspect failures",
  text: "Summarize why the build failed.",
  when: "on chat-failed",
  on: true,
} as const;

function save(paused = false, on = true): void {
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [
      { id: "shop", path: "/p/shop", starred: false, routines: [{ ...failure, on }] },
      { id: "docs", path: "/p/docs", starred: false },
    ],
    routines: { paused },
  });
}

function finish(
  chatId: string,
  projectId = "shop",
  options: { ion?: boolean; done?: boolean; private?: boolean; limited?: boolean } = {},
): void {
  store.append({
    type: EV.chatCreated,
    chatId,
    runId: null,
    origin: "daemon",
    data: { title: chatId, projectId, ...(options.ion ? { by: "ion" } : {}) },
  });
  if (options.private)
    store.append({
      type: EV.chatMemory,
      chatId,
      runId: null,
      origin: "daemon",
      data: { on: false },
    });
  if (options.limited)
    store.append({
      type: EV.error,
      chatId,
      runId: `${chatId}-run`,
      origin: "daemon",
      data: { code: "usage_limit", retryable: false, message: "Quota reached", limit: {} },
    });
  store.append({
    type: EV.runFinished,
    chatId,
    runId: `${chatId}-run`,
    origin: "daemon",
    data: { status: options.done ? "done" : "failed" },
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
  db = openDb(":memory:");
  store = new EventStore(db, allViews);
  configFile = join(mkdtempSync(join(tmpdir(), "ion-event-routines-")), "config.toml");
  start = vi.fn(async () => ({ chatId: "started" }));
});

afterEach(() => {
  db.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("claims a new failed chat once across restart and ignores project history", async () => {
  finish("old");
  save();
  await make().tick();
  expect(start).not.toHaveBeenCalled();

  advance(1);
  finish("new");
  await make().tick();
  expect(start).toHaveBeenCalledExactlyOnceWith("shop", failure, "event");

  await make().tick();
  expect(start).toHaveBeenCalledTimes(1);
});

it("accepts only failures of chats you started in that project", async () => {
  save();
  const routines = make();
  await routines.tick();
  finish("elsewhere", "docs");
  finish("other-routine", "shop", { ion: true });
  finish("passed", "shop", { done: true });
  await routines.tick();
  expect(start).not.toHaveBeenCalled();
});

// December 5 review: each routine loaded the entire chat table just to check the run that ended.
it("claims a new matching result without listing unrelated chats", async () => {
  save();
  const routines = make();
  await routines.tick();
  const list = vi.spyOn(chatsView, "list");
  finish("matching");
  await routines.tick();
  expect(start).toHaveBeenCalledExactlyOnceWith("shop", failure, "event");
  expect(list).not.toHaveBeenCalled();
});

it("does not start work from a chat you asked ion not to remember", async () => {
  save();
  const routines = make();
  await routines.tick();
  finish("private", "shop", { private: true });
  await routines.tick();
  expect(start).not.toHaveBeenCalled();
});

it("does not treat a chat reaching its agent's quota as a failure trigger", async () => {
  save();
  const routines = make();
  await routines.tick();
  finish("quota-wait", "shop", { limited: true });
  await routines.tick();
  expect(start).not.toHaveBeenCalled();
});

it("claims a successful finish separately from a failure", async () => {
  const completed = { ...failure, when: "on chat-finished" };
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [{ id: "shop", path: "/p/shop", starred: false, routines: [completed] }],
  });
  const routines = make();
  await routines.tick();
  finish("failed");
  await routines.tick();
  expect(start).not.toHaveBeenCalled();
  finish("done", "shop", { done: true });
  await routines.tick();
  expect(start).toHaveBeenCalledExactlyOnceWith("shop", completed, "event");
});

it.each(["pause all", "turn off"])("does not revive events after %s and a restart", async (mode) => {
  save();
  const routines = make();
  await routines.tick();
  save(mode === "pause all", mode !== "turn off");
  finish("while-held");
  save();
  routines.hold("shop", failure.id);
  await make().tick();
  expect(start).not.toHaveBeenCalled();

  finish("after-resume");
  await make().tick();
  expect(start).toHaveBeenCalledTimes(1);
});

it("holds the event before starting work so an interrupted dispatch cannot start twice", async () => {
  save();
  const routines = make();
  await routines.tick();
  let release!: () => void;
  start.mockReturnValueOnce(
    new Promise<{ chatId: string }>((resolve) => {
      release = () => resolve({ chatId: "started" });
    }),
  );

  finish("new");
  const pending = routines.tick();
  expect(start).toHaveBeenCalledTimes(1);
  await make().tick();
  expect(start).toHaveBeenCalledTimes(1);

  release();
  await pending;
});

it("coalesces a burst and keeps the 15 minute floor across restart", async () => {
  save();
  const routines = make();
  await routines.tick();
  finish("first");
  finish("second");
  await routines.tick();
  expect(start).toHaveBeenCalledTimes(1);

  advance(14);
  finish("inside-floor");
  await make().tick();
  expect(start).toHaveBeenCalledTimes(1);

  advance(1);
  finish("after-floor");
  await make().tick();
  expect(start).toHaveBeenCalledTimes(2);
});
