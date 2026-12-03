import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "@ion/client";
import { DEFAULT_CONFIG, loadUserConfig, saveUserConfig } from "@ion/config";
import { EV, type IonEvent } from "@ion/schema";
import { expect, it } from "vitest";
import { harnessInfos } from "../api/commands.js";
import { startServer } from "../api/server.js";
import { isolate, pathWithout, until } from "./eval-env.js";

const project = "storefront";
const readme = "# Storefront QA\n\nSynthetic checkout and refunds release verification.\n";

function fixture(quick: string) {
  const home = mkdtempSync(join(tmpdir(), "ion-reminder-eval-"));
  const repo = join(home, project);
  mkdirSync(repo);
  writeFileSync(join(repo, "README.md"), readme);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  const configFile = join(home, "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    ion: { quick, quickEffort: "low" },
    projects: [{ id: project, path: repo, starred: false }],
    notifications: { ...DEFAULT_CONFIG.notifications, briefing: { on: false, at: "08:30" } },
  });
  return { home, repo, configFile };
}

type Client = Awaited<ReturnType<typeof connect>>;

function talk(client: Client, events: IonEvent[], owner: string, routineProject?: string) {
  return async (text: string) => {
    const start = events.length;
    await client.call("ion.message", { ionId: owner, text, ...(routineProject ? { routineProject } : {}) });
    const reply = await until(
      () => events.slice(start).find((event) => event.type === EV.ionSaid && event.chatId === `ion:${owner}`),
      155_000,
    );
    return (reply.data as { text: string }).text;
  };
}

async function verifyWeekendHandoff(env: { client: Client; events: IonEvent[]; configFile: string }) {
  const { client, events, configFile } = env;
  const tell = talk(client, events, "chief");
  const reminders = () => loadUserConfig(configFile).config.routines?.entries ?? [];
  const confirmation = await tell(
    "For the checkout release, QA has already approved the cart tests. The finance export is still pending. Don't start work. Every Monday at 09:15, remind me to reconcile the refund ledger before signing off.",
  );
  expect(confirmation).toMatch(/refund/i);
  expect(reminders()).toHaveLength(1);
  const id = reminders()[0]!.id;
  expect(reminders()[0]).toMatchObject({
    owner: "chief",
    text: expect.stringMatching(/refund/i),
    repeat: "mon 09:15",
  });
  await tell("Finance moved the export back one day. Move that reminder to Tuesdays and keep the same time.");
  expect(reminders()).toHaveLength(1);
  expect(reminders()[0]).toMatchObject({ id, repeat: "tue 09:15" });
  const stopped = await tell(
    "Finance is taking over reconciliation entirely. Stop that refund ledger reminder.",
  );
  expect(reminders(), stopped).toEqual([]);
}

async function verifyProjectRelease(env: { client: Client; events: IonEvent[]; configFile: string }) {
  const { client, events, configFile } = env;
  const tell = talk(client, events, project);
  const reminders = () => loadUserConfig(configFile).config.routines?.entries ?? [];
  const confirmation = await tell(
    "The checkout regression has a QA owner already. This is just for me: in two hours, remind me to compare the chargeback fixture against the refund export after QA posts it.",
  );
  expect(confirmation).toMatch(/chargeback|refund/i);
  expect(reminders()).toHaveLength(1);
  const created = reminders()[0]!;
  expect(created).toMatchObject({ owner: project, text: expect.stringMatching(/chargeback/i) });
  expect(created.repeat).toBeUndefined();
  expect(Date.parse(created.nextAt) - Date.now()).toBeGreaterThan(115 * 60_000);
  expect(Date.parse(created.nextAt) - Date.now()).toBeLessThan(125 * 60_000);
  await tell(
    "QA needs another hour. Set that same one-time chargeback reminder for three hours from now instead.",
  );
  expect(reminders()).toHaveLength(1);
  expect(reminders()[0]).toMatchObject({ id: created.id, owner: project });
  expect(Date.parse(reminders()[0]!.nextAt) - Date.now()).toBeGreaterThan(175 * 60_000);
  expect(Date.parse(reminders()[0]!.nextAt) - Date.now()).toBeLessThan(185 * 60_000);
  const stopped = await tell(
    "QA compared the fixture before the handoff. Cancel my reminder about the chargeback fixture.",
  );
  expect(reminders(), stopped).toEqual([]);
}

async function verifyWorkRoutine(env: { client: Client; events: IonEvent[]; configFile: string }) {
  const { client, events, configFile } = env;
  const routines = () =>
    loadUserConfig(configFile).config.projects.find((p) => p.id === project)?.routines ?? [];
  const askChief = talk(client, events, "chief");
  const selected = talk(client, events, "chief", project);
  const request =
    "At 09:00 tomorrow, regenerate the checkout refund fixture report. Read fixtures/refunds.csv and write only the Markdown report in docs/qa-refunds.md. Leave the input alone. Set a one-time work routine.";
  const question = await askChief(request);
  expect(question).toContain("?");
  expect(question).toMatch(/project|repo|storefront/i);
  expect(routines()).toEqual([]);
  await selected(request);
  const [created] = routines();
  expect(routines()).toHaveLength(1);
  expect(created).toMatchObject({
    when: expect.stringMatching(/^once /),
    text: expect.stringMatching(/docs\/qa-refunds\.md/),
    request,
  });
  await selected("QA moved the review. Move the refund fixture report work routine to 11:30 tomorrow.");
  expect(routines()).toMatchObject([{ id: created!.id, when: expect.stringMatching(/^once /) }]);
  expect(routines()[0]!.when).not.toBe(created!.when);
  await selected("QA generated the report already. Stop that refund fixture work routine.");
  expect(routines()).toEqual([]);
}

const cases = [
  { id: "opencode", mode: "opencode:opencode-go/deepseek-v4.1-flash", enabled: process.env.ION_LIVE },
  { id: "grok", mode: "grok-build", enabled: process.env.ION_LIVE_GROK },
];

async function run(c: (typeof cases)[number]) {
  const { home, repo, configFile } = fixture(c.mode);
  const restore = isolate(home, c.id === "opencode");
  const oldPath = process.env.PATH;
  process.env.PATH = pathWithout(
    home,
    ["opencode", "grok", "codex", "claude"].filter((agent) => agent !== c.id),
  );
  let shutdown: (() => Promise<void>) | undefined;
  try {
    const srv = await startServer({ dataDir: join(home, "data"), configFile, home, port: 0 });
    shutdown = srv.close;
    // A cold opencode can run setup, sign-in and catalog probes in sequence. Wait from this read's start,
    // since all repetitions share the module's harness cache and its first-server startup window.
    const agent = (await harnessInfos.checked(95_000)).find((h) => h.id === c.mode.split(":")[0]);
    expect(agent, `${c.id} readiness probe did not complete`).toBeDefined();
    expect(agent?.installed, `${c.id} is not installed`).toBe(true);
    expect(agent?.signedIn, `${c.id} is not signed in`).toBe(true);
    const client = await connect({ port: srv.port, token: srv.token });
    try {
      const events: IonEvent[] = [];
      await client.subscribe({ fromNow: true }, (event) => events.push(event));
      if (process.env.ION_WORK_EVAL === "1") {
        await verifyWorkRoutine({ client, events, configFile });
      } else {
        await verifyWeekendHandoff({ client, events, configFile });
        await verifyProjectRelease({ client, events, configFile });
      }
      expect(
        events.some((e) => e.type === EV.ionSession && (e.data as { harness: string }).harness === agent?.id),
      ).toBe(true);
      expect(events.filter((event) => event.type === EV.chatCreated)).toEqual([]);
      expect(readFileSync(join(repo, "README.md"), "utf8")).toBe(readme);
    } finally {
      client.close();
    }
  } finally {
    try {
      await shutdown?.();
    } finally {
      restore();
      if (oldPath === undefined) delete process.env.PATH;
      else process.env.PATH = oldPath;
    }
  }
}

for (const c of cases) {
  const runs = Number(process.env.ION_REMINDER_EVAL_RUNS ?? (c.id === "opencode" ? 3 : 1));
  for (let runNumber = 1; runNumber <= runs; runNumber++) {
    it.skipIf(c.enabled !== "1")(
      `${c.id} ${process.env.ION_WORK_EVAL === "1" ? "work routine" : "reminder"} conversations, repetition ${runNumber}`,
      () => run(c),
      970_000,
    );
  }
}
