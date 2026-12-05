import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { connect } from "@ion/client";
import { DEFAULT_CONFIG, loadUserConfig, saveUserConfig, type UserConfig } from "@ion/config";
import { EV, type IonEvent } from "@ion/schema";
import { afterEach, expect, it, vi } from "vitest";
import { startServer } from "../api/server.js";
import { memorySecrets } from "../secrets/index.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { Routines } from "./routines.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function fixture(settings: Partial<UserConfig> = {}) {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-reports-")), "config.toml");
  const now = new Date();
  const nextAt = new Date(now.getTime() - 2 * 60_000).toISOString();
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    notifications: { ...DEFAULT_CONFIG.notifications, quiet: { on: false, from: "22:00", to: "08:00" } },
    projects: [{ id: "storefront", path: "/p/storefront", starred: false }],
    routines: {
      paused: false,
      entries: [
        { id: "chief-report", owner: "chief", does: "report", text: "Summarize questions", nextAt },
        {
          id: "project-report",
          owner: "storefront",
          does: "report",
          text: "Summarize today's chats",
          nextAt,
          repeat: "daily 09:00",
        },
      ],
    },
    ...settings,
  });
  const db = openDb(":memory:");
  const store = new EventStore(db, allViews);
  return { configFile, nextAt, db, store };
}

it("reports once per due slot and resumes its schedule across a restart", async () => {
  const { configFile, nextAt, db, store } = fixture();
  const report = vi.fn(async () => ({}));
  const start = vi.fn();
  const boot = () => new Routines({ db, store, configFile, start, report });
  await boot().tick();
  await boot().tick();
  expect(start).not.toHaveBeenCalled();
  expect(report.mock.calls).toEqual([
    ["chief", "Summarize questions"],
    ["storefront", "Summarize today's chats"],
  ]);
  expect(store.read({ types: [EV.routineRan] }).map((event) => event.data)).toEqual([
    expect.objectContaining({ does: "report", projectId: "chief", routineId: "chief-report", due: nextAt }),
    expect.objectContaining({
      does: "report",
      projectId: "storefront",
      routineId: "project-report",
      due: nextAt,
    }),
  ]);
  expect(loadUserConfig(configFile).config.routines?.entries).toEqual([
    expect.objectContaining({
      id: "project-report",
      does: "report",
      nextAt: expect.not.stringMatching(nextAt),
    }),
  ]);
  db.close();
});

// Independent review: one report's agent turn can span several ticks for unrelated project work.
it("starts due work on later ticks while a report is in flight", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 4, 8, 59));
  const data = fixture({
    projects: [
      {
        id: "storefront",
        path: "/p/storefront",
        starred: false,
        routines: [
          { id: "morning", name: "Morning check", when: "daily 09:00", text: "Check fixtures.", on: true },
        ],
      },
    ],
  });
  const reply = Promise.withResolvers<Record<string, never>>();
  const report = vi.fn(() => reply.promise);
  const start = vi.fn(async () => ({ chatId: "work-chat" }));
  const scheduler = new Routines({ ...data, start, report });
  const first = scheduler.tick();
  await Promise.resolve();
  expect(report).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date(2026, 11, 4, 9));
  await scheduler.tick();
  expect(start).toHaveBeenCalledExactlyOnceWith(
    "storefront",
    expect.objectContaining({ id: "morning" }),
    "schedule",
  );
  expect(report).toHaveBeenCalledTimes(1);
  reply.resolve({});
  await first;
  data.db.close();
});

// Independent review: stopping while a report is in flight must leave later due reports for the next daemon.
it("does not claim another report as it stops", async () => {
  const data = fixture();
  const reply = Promise.withResolvers<Record<string, never>>();
  const report = vi.fn(() => reply.promise);
  const scheduler = new Routines({ ...data, start: vi.fn(), report });
  const running = scheduler.tick();
  expect(report).toHaveBeenCalledTimes(1);
  scheduler.start()();
  reply.resolve({});
  await running;
  expect(report).toHaveBeenCalledTimes(1);
  expect(loadUserConfig(data.configFile).config.routines?.entries).toMatchObject([
    { id: "project-report", nextAt: data.nextAt },
  ]);
  data.db.close();
});

// Independent review: the tick time must not let a later report start after quiet hours began.
it("rechecks quiet hours before each report", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 4, 21, 59));
  const data = fixture({
    notifications: { ...DEFAULT_CONFIG.notifications, quiet: { on: true, from: "22:00", to: "08:00" } },
  });
  const report = vi.fn(async () => {
    vi.setSystemTime(new Date(2026, 11, 4, 22));
    return {};
  });
  await new Routines({ ...data, start: vi.fn(), report }).tick();
  expect(report).toHaveBeenCalledTimes(1);
  expect(loadUserConfig(data.configFile).config.routines?.entries).toMatchObject([
    { id: "project-report", nextAt: data.nextAt },
  ]);
  data.db.close();
});

it("posts scheduled reports in both owners' chats without starting worker chats", async () => {
  vi.stubEnv("ION_ALLOW_FAKE", "1");
  const project = mkdtempSync(join(tmpdir(), "ion-reports-project-"));
  const { configFile, db } = fixture({
    ion: { ...DEFAULT_CONFIG.ion, quick: "fake" },
    projects: [{ id: "storefront", path: project, starred: false, harness: "fake" }],
  });
  db.close();
  const { config } = loadUserConfig(configFile);
  const entries = config.routines?.entries?.map((r) => ({ ...r, text: "please check storefront" })) ?? [];
  saveUserConfig(configFile, { ...config, routines: { paused: false, entries } });
  const home = dirname(configFile);
  const server = await startServer({
    configFile,
    dataDir: join(home, "data"),
    home,
    secrets: memorySecrets(),
  });
  const client = await connect(server);
  try {
    const seen: IonEvent[] = [];
    await client.subscribe({}, (event) => seen.push(event));
    await vi.waitFor(() => expect(seen.filter((event) => event.type === EV.routineRan)).toHaveLength(2));
    const reports = seen.filter((event) => event.type === EV.ionSaid && event.runId);
    expect(reports.map((event) => event.chatId)).toEqual(["ion:chief", "ion:storefront"]);
    expect(reports.map((event) => event.data)).toEqual([
      { text: "Report: please check storefront\n\nThis is storefront." },
      { text: "Report: please check storefront\n\nThis is storefront." },
    ]);
    expect(seen.some((event) => event.type === EV.ionHeard)).toBe(false);
    expect(await client.call("chats.list", {})).toEqual([]);
    expect(
      await client.call("routine.save", {
        ionId: "storefront",
        routineId: "project-report",
        when: "every 1h",
      }),
    ).toMatchObject({ does: "report", repeat: "every 1h" });
  } finally {
    client.close();
    await server.close();
  }
});
