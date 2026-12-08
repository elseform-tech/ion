import { connect } from "@ion/client";
import { DEFAULT_CONFIG, loadUserConfig, saveUserConfig } from "@ion/config";
import { EV, type IonEvent, type UsageReading } from "@ion/schema";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { startServer } from "./server.js";

const readUsage = vi.hoisted(() => vi.fn<(agent: string) => UsageReading | null>());
const agents = ["codex", "fake"];
const MINUTE = 60_000;

vi.mock("../adapters/registry.js", async (original) => {
  const registry = await original<typeof import("../adapters/registry.js")>();
  return {
    ...registry,
    harnessIds: () => agents,
    listedHarnessIds: () => agents,
    getHarness: (id: string) => {
      const harness = agents.includes(id) ? registry.getHarness("fake") : null;
      if (!harness) return null;
      const label = id === "codex" ? "Codex" : harness.label;
      return { ...harness, label, adapter: { ...harness.adapter, id, readUsage: async () => readUsage(id) } };
    },
  };
});

beforeEach(() => {
  vi.stubEnv("ION_ALLOW_FAKE", "1");
  vi.stubEnv("ION_DEBUG", "1");
  vi.stubEnv("ION_FAKE_JUDGE", "deny");
});
afterEach(() => vi.unstubAllEnvs());

function workspace() {
  const root = mkdtempSync(join(tmpdir(), "ion-quota-"));
  const home = join(root, "home");
  const dataDir = join(root, "data");
  const configFile = join(home, "config.toml");
  mkdirSync(dataDir, { recursive: true });
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    folders: { projects: join(root, "projects") },
    access: { ...DEFAULT_CONFIG.access, judge: "fake" },
    routing: { ...DEFAULT_CONFIG.routing, order: ["codex", "fake"] },
  });
  return { root, home, dataDir, configFile };
}

async function open(work: ReturnType<typeof workspace>, liveUsage = false) {
  const server = await startServer({ ...work, liveUsage });
  const client = await connect({ port: server.port, token: server.token });
  const events: IonEvent[] = [];
  await client.subscribe({}, (event) => events.push(event));
  const close = async () => {
    client.close();
    await server.close();
  };
  const runEvent = (runId: string, type: IonEvent["type"]) =>
    events.find((event) => event.runId === runId && event.type === type);
  return { client, close, runEvent };
}

function withUsage(usedPercent: number, resetsAt: string): UsageReading {
  return {
    billing: "subscription",
    windows: [{ name: "week", usedPercent, resetsAt, ...(usedPercent === 100 ? { status: "limited" } : {}) }],
    ...(usedPercent === 100 ? { limitedUntil: resetsAt } : {}),
  };
}

function seedUsage(dataDir: string, resetsAt: string) {
  const db = openDb(join(dataDir, "ion.db"));
  try {
    const store = new EventStore(db, allViews);
    for (const [harness, percent, ago] of [
      ["codex", 10, 31],
      ["fake", 76, 0],
    ] as const)
      store.append({
        chatId: null,
        runId: null,
        origin: "daemon",
        type: EV.usageRead,
        ts: new Date(Date.now() - ago * MINUTE).toISOString(),
        data: { harness, ...withUsage(percent, resetsAt) },
      });
  } finally {
    db.close();
  }
}

async function routedChat(ion: Awaited<ReturnType<typeof open>>, harness: string, reason: string) {
  const { runId } = await ion.client.call("ask", { text: "hello" });
  await vi.waitFor(() =>
    expect(ion.runEvent(runId, EV.runQueued)?.data).toMatchObject({
      harness,
      reason: expect.stringContaining(reason),
    }),
  );
  await vi.waitFor(() => expect(ion.runEvent(runId, EV.runFinished)?.data).toMatchObject({ status: "done" }));
}

it("routes against fresh quota and publishes readings after a controlled account read", async () => {
  const work = workspace();
  const resetsAt = new Date(Date.now() + 60 * MINUTE).toISOString();
  seedUsage(work.dataDir, resetsAt);
  const first = await open(work);
  try {
    await routedChat(first, "fake", "Codex has no recent usage info");
  } finally {
    await first.close();
  }

  const { config } = loadUserConfig(work.configFile);
  saveUserConfig(work.configFile, { ...config, routing: { ...config.routing, order: ["fake", "codex"] } });
  readUsage.mockImplementation((harness) => withUsage(harness === "fake" ? 100 : 20, resetsAt));
  const refreshed = await open(work, true);
  try {
    await vi.waitFor(
      async () => {
        const list = await refreshed.client.call("usage.list", {});
        expect(list).toEqual([
          expect.objectContaining({ harness: "codex", windows: withUsage(20, resetsAt).windows }),
          expect.objectContaining({
            harness: "fake",
            windows: withUsage(100, resetsAt).windows,
            limitedUntil: resetsAt,
            source: "live",
          }),
        ]);
      },
      { timeout: 8000, interval: 100 },
    );
    await routedChat(refreshed, "codex", "ready for this chat");
  } finally {
    await refreshed.close();
  }
}, 15_000);

async function addProject(ion: Awaited<ReturnType<typeof open>>, root: string, project: string) {
  const path = join(root, project);
  mkdirSync(path);
  writeFileSync(join(path, "README.md"), "# Quota acceptance fixture\n");
  await ion.client.call("projects.add", { path, confirm: true });
}

async function requestedEdit(
  ion: Awaited<ReturnType<typeof open>>,
  projectId: string,
  text: string,
  choice: "allow" | "deny",
) {
  const chat = await ion.client.call("ask", { text, projectId, harness: "fake", access: "auto" });
  const getNeed = async () => (await ion.client.call("needs.list", { chatId: chat.chatId }))[0];
  await vi.waitFor(async () => expect(await getNeed()).toMatchObject({ kind: "ask", blocked: true }));
  const need = (await getNeed())!;
  const label = choice === "allow" ? `Always allow in ${projectId}` : "Don't allow";
  const option = need.choices?.findIndex((item) => item.label === label) ?? -1;
  expect(option).toBeGreaterThanOrEqual(0);
  expect((await ion.client.call("chat.diff", chat)).files).toEqual([]);
  await ion.client.call("need.answer", { needId: need.needId, choice: option + 1 });
  await vi.waitFor(() => expect(ion.runEvent(chat.runId, EV.runFinished)).toBeDefined());
  return chat;
}

it("keeps an approved edit exact and project-scoped across a daemon restart", async () => {
  const work = workspace();
  const first = await open(work);
  try {
    await addProject(first, work.root, "storefront");
    await addProject(first, work.root, "ledger");
    const original = await requestedEdit(first, "storefront", "gated-edit", "allow");
    expect((await first.client.call("chat.diff", original)).files).toMatchObject([
      { path: ".gitattributes", patch: expect.stringContaining("+*.txt text") },
    ]);
  } finally {
    await first.close();
  }

  const restarted = await open(work);
  try {
    const chat = await restarted.client.call("ask", {
      text: "gated-edit",
      projectId: "storefront",
      harness: "fake",
      access: "auto",
    });
    await vi.waitFor(() => expect(restarted.runEvent(chat.runId, EV.runFinished)).toBeDefined());
    expect(restarted.runEvent(chat.runId, EV.approvalResolved)?.data).toMatchObject({
      by: "you",
      decision: "allow",
      reason: "You always allow this",
    });
    expect((await restarted.client.call("chat.diff", chat)).files).toMatchObject([
      { path: ".gitattributes", patch: expect.stringContaining("+*.txt text") },
    ]);
    for (const [project, text] of [
      ["storefront", "gated-edit variant"],
      ["ledger", "gated-edit"],
    ] as const) {
      const denied = await requestedEdit(restarted, project, text, "deny");
      expect((await restarted.client.call("chat.diff", denied)).files).toEqual([]);
    }
  } finally {
    await restarted.close();
  }
}, 15_000);
