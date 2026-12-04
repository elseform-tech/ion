import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { connect } from "@ion/client";
import { DEFAULT_CONFIG, loadUserConfig, saveUserConfig } from "@ion/config";
import { EV, type IonEvent } from "@ion/schema";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EventStore } from "../store/index.js";
import { startServer } from "./server.js";

type Connection = Awaited<ReturnType<typeof open>>;
let home: string;
let session: Connection | null = null;

async function open() {
  const server = await startServer({
    home,
    dataDir: join(home, "data"),
    configFile: join(home, "config.toml"),
  });
  const browser = await connect({ port: server.port, token: server.token });
  const events: IonEvent[] = [];
  await browser.subscribe({}, (event) => events.push(event));
  const close = async () => {
    browser.close();
    await server.close();
  };
  return { server, browser, events, close };
}

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "ion-routine-undo-"));
  const path = join(home, "storefront");
  mkdirSync(path);
  vi.stubEnv("ION_AGENTS_PATH", "");
  saveUserConfig(join(home, "config.toml"), {
    ...DEFAULT_CONFIG,
    folders: { projects: join(home, "projects") },
    projects: [{ id: "storefront", path, starred: false }],
  });
  session = await open();
});

afterEach(async () => {
  await session?.close();
  session = null;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function restart(): Promise<Connection> {
  await session?.close();
  session = null;
  session = await open();
  return session;
}

function failOneAppend(type: IonEvent["type"]) {
  const append = EventStore.prototype.append;
  const fault = vi.spyOn(EventStore.prototype, "append").mockImplementation(function (
    this: EventStore,
    event,
  ) {
    if (event.type !== type) return append.call(this, event);
    fault.mockRestore();
    throw new Error("Injected store failure");
  });
}

const reminder = { does: "remind", text: "Check the refund ledger", when: "mon 09:00" };
const work = {
  does: "work",
  name: "Check the refund ledger",
  text: "Read the refund ledger and summarize it without editing files.",
  when: "mon 09:00",
};

async function schedule(ion: Connection, input: typeof reminder | typeof work, ionId: string) {
  const token = ion.server.grants.create({
    kind: "ion",
    ionId,
    projects: ["storefront"],
    turnId: "test-turn",
    request: `Schedule this for storefront every Monday at 9. ${input.text}`,
    routineProject: "storefront",
  });
  const client = new Client({ name: "routine-test", version: "0" });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${ion.server.port}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  try {
    const result = await client.callTool({ name: "routine_add", arguments: input });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  } finally {
    await client.close();
  }
}

function receipts(ion: Connection) {
  return ion.events.flatMap((e) => {
    if (e.type !== EV.ionSaid) return [];
    const { card } = e.data as { card?: { kind: string; undoId: string } };
    return card?.kind === "routineSaved" ? [card] : [];
  });
}

it.each([
  { input: reminder, owner: "storefront", issuer: "storefront" },
  { input: work, owner: "storefront", issuer: "chief" },
])("undoes a chat-created $input.does after the daemon restarts", async ({ input, owner, issuer }) => {
  const first = session!;
  await schedule(first, input, issuer);
  await vi.waitFor(() => expect(receipts(first)).toHaveLength(1));
  const { undoId } = receipts(first)[0]!;
  const alternate = issuer === "chief" ? "storefront" : "chief";
  await expect(first.browser.call("routine.undo", { ionId: alternate, undoId })).rejects.toThrow();
  expect((await first.browser.call("routine.list", { ionId: owner })).routines).toHaveLength(1);
  await first.close();
  session = null;

  const reopened = await open();
  session = reopened;
  await reopened.browser.call("routine.undo", { ionId: issuer, undoId });
  await reopened.browser.call("routine.undo", { ionId: issuer, undoId });
  expect((await reopened.browser.call("routine.list", { ionId: owner })).routines).toEqual([]);
  await vi.waitFor(() => expect(reopened.events.filter((e) => e.type === EV.routineUndone)).toHaveLength(1));
});

it("does not give a new Undo action for a reminder that was already present", async () => {
  const ion = session!;
  const ionId = "storefront";
  const added = await ion.browser.call("routine.save", { ionId, ...reminder });
  await schedule(ion, reminder, ionId);
  expect((await ion.browser.call("routine.list", { ionId })).routines).toMatchObject([{ id: added.id }]);
  expect(receipts(ion)).toEqual([]);
});

it("rejects Undo after an edit, even if the old schedule is entered again", async () => {
  const ion = session!;
  const projectId = "storefront";
  await schedule(ion, work, projectId);
  await vi.waitFor(() => expect(receipts(ion)).toHaveLength(1));
  const { undoId } = receipts(ion)[0]!;
  const routineId = "check-the-refund-ledger";
  for (const when of ["tue 09:00", work.when])
    await ion.browser.call("routine.update", { projectId, routineId, when });
  await expect(ion.browser.call("routine.undo", { ionId: projectId, undoId })).rejects.toThrow();
  expect((await ion.browser.call("routine.list", { ionId: projectId })).routines).toHaveLength(1);
});

it("keeps a replacement work routine with the old name and schedule", async () => {
  const ion = session!;
  const projectId = "storefront";
  await schedule(ion, work, projectId);
  await vi.waitFor(() => expect(receipts(ion)).toHaveLength(1));
  const { undoId } = receipts(ion)[0]!;
  await ion.browser.call("routine.remove", { projectId, routineId: "check-the-refund-ledger" });
  await schedule(ion, work, projectId);
  await expect(ion.browser.call("routine.undo", { ionId: projectId, undoId })).rejects.toThrow();
  expect((await ion.browser.call("routine.list", { ionId: projectId })).routines).toMatchObject([
    { id: "storefront/check-the-refund-ledger", repeat: work.when },
  ]);
});

it("recovers a missing confirmation card for a schedule saved before an interruption", async () => {
  const ion = session!;
  failOneAppend(EV.ionSaid);
  await expect(schedule(ion, reminder, "chief")).rejects.toThrow("Injected store failure");
  expect((await ion.browser.call("routine.list", { ionId: "chief" })).routines).toHaveLength(1);
  expect(receipts(ion)).toEqual([]);
  const reopened = await restart();
  await vi.waitFor(() => expect(receipts(reopened)).toHaveLength(1));
  await schedule(reopened, reminder, "chief");
  expect(receipts(reopened)).toHaveLength(1);
});

it("finishes an interrupted Undo after reopening the daemon", async () => {
  const ion = session!;
  const ionId = "chief";
  await schedule(ion, reminder, ionId);
  await vi.waitFor(() => expect(receipts(ion)).toHaveLength(1));
  const { undoId } = receipts(ion)[0]!;
  failOneAppend(EV.routineUndone);
  await expect(ion.browser.call("routine.undo", { ionId, undoId })).rejects.toThrow();
  expect((await ion.browser.call("routine.list", { ionId })).routines).toEqual([]);
  const reopened = await restart();
  await vi.waitFor(() => expect(reopened.events.some((e) => e.type === EV.routineUndone)).toBe(true));
  await expect(reopened.browser.call("routine.undo", { ionId, undoId })).resolves.toEqual({ ok: true });
});

it("leaves a later edit in place when recovering a pending Undo", async () => {
  const ion = session!;
  const ionId = "storefront";
  await schedule(ion, work, ionId);
  await vi.waitFor(() => expect(receipts(ion)).toHaveLength(1));
  const { undoId } = receipts(ion)[0]!;
  const append = EventStore.prototype.append;
  const fault = vi.spyOn(EventStore.prototype, "append").mockImplementation(function (
    this: EventStore,
    event,
  ) {
    const stored = append.call(this, event);
    if (event.type !== EV.routineUndoRequested) return stored;
    fault.mockRestore();
    throw new Error("Stopped after saving the Undo intent");
  });
  await expect(ion.browser.call("routine.undo", { ionId, undoId })).rejects.toThrow();
  await ion.browser.call("routine.update", {
    projectId: ionId,
    routineId: "check-the-refund-ledger",
    when: "tue 10:00",
  });
  const reopened = await restart();
  await vi.waitFor(() =>
    expect(reopened.events.find((e) => e.type === EV.routineUndone)?.data).toMatchObject({
      undoId,
      changed: true,
    }),
  );
  expect((await reopened.browser.call("routine.list", { ionId })).routines).toMatchObject([
    { repeat: "tue 10:00" },
  ]);
});

it("refuses ambiguous work-routine IDs without removing either record", async () => {
  const ion = session!;
  const ionId = "storefront";
  await schedule(ion, work, ionId);
  await vi.waitFor(() => expect(receipts(ion)).toHaveLength(1));
  const { undoId } = receipts(ion)[0]!;
  const file = join(home, "config.toml");
  const { config } = loadUserConfig(file);
  const project = config.projects[0]!;
  const saved = project.routines![0]!;
  saveUserConfig(file, {
    ...config,
    projects: [{ ...project, routines: [saved, { ...saved, text: "Other work" }] }],
  });
  await expect(ion.browser.call("routine.undo", { ionId, undoId })).rejects.toThrow();
  expect((await ion.browser.call("routine.list", { ionId })).routines).toHaveLength(2);
});

it("keeps Undo available after a recurring reminder advances to its next slot", async () => {
  const ion = session!;
  const ionId = "chief";
  await schedule(ion, reminder, ionId);
  await vi.waitFor(() => expect(receipts(ion)).toHaveLength(1));
  const { undoId } = receipts(ion)[0]!;
  const file = join(home, "config.toml");
  const { config } = loadUserConfig(file);
  const saved = config.routines!.entries![0]!;
  const nextAt = new Date(Date.parse(saved.nextAt) + 7 * 86_400_000).toISOString();
  saveUserConfig(file, { ...config, routines: { paused: false, entries: [{ ...saved, nextAt }] } });
  await ion.browser.call("routine.undo", { ionId, undoId });
  expect((await ion.browser.call("routine.list", { ionId })).routines).toEqual([]);
});
