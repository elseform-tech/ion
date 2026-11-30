import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, type HookEntry, saveUserConfig } from "@ion/config";
import { EV } from "@ion/schema";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { JudgeInput } from "../access/judge.js";
import type { SandboxReport } from "../needs/blocked-watch.js";
import { SandboxAsks } from "../needs/sandbox-asks.js";
import { NeedsService } from "../needs/service.js";
import { hookSandbox } from "../runs/sandbox.js";
import { createSigner } from "../secrets/consent-key.js";
import { memorySecrets } from "../secrets/index.js";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { DenialReader } from "../workspace/denials.js";
import { hookHasher } from "./consent.js";
import { Hooks } from "./index.js";

// The user, 2026-11-29: a hook's write that ion's sandbox blocks is learned from macOS (never the hook's text) and
// decided by whoever approved the call: in Auto the judge (fits: allowed for this chat, no question; else one
// question), in Full the hook writes as the agent does (nothing asked). ion's folders are never allowed or asked.

const sign = createSigner(memorySecrets());
let reader: DenialReader;
let readable = false;

beforeAll(async () => {
  if (process.platform !== "darwin") return;
  reader = new DenialReader().start();
  await reader.ready;
  // Inside another sandbox the log shows no Sandbox entries at all: these tests can't run there.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ion-probe-")));
  const seen: string[] = [];
  const off = reader.watch("probe-hooks", (d) => seen.push(d.target));
  writeFileSync(
    join(dir, "p.sb"),
    `(version 1)(allow default)(deny file-write* (subpath "${dir}/x") (with message "ion:probe-hooks"))\n`,
  );
  spawnSync("/usr/bin/sandbox-exec", ["-f", join(dir, "p.sb"), "/usr/bin/touch", join(dir, "x")]);
  for (let i = 0; i < 100 && !seen.length; i++) await new Promise((r) => setTimeout(r, 20));
  off();
  readable = seen.length > 0;
  if (process.env.ION_DEBUG_PROBE)
    writeFileSync(process.env.ION_DEBUG_PROBE, JSON.stringify({ dir, seen, readable }));
});
afterAll(() => reader?.stop());

let db: Db;
let store: EventStore;
let home: string;
let dataDir: string;
let configFile: string;
let needs: NeedsService;
let judged: JudgeInput[];
let verdict: "allow" | "deny";

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "ion-hrep-")));
  dataDir = join(home, "data");
  configFile = join(home, "config.toml");
  db = openDb(join(home, "ion.db"));
  store = new EventStore(db, allViews);
  needs = new NeedsService(store, db);
  judged = [];
  verdict = "allow";
});

async function save(list: Omit<HookEntry, "on">[]) {
  const all = list.map((h) => ({ on: true, ...h })) as HookEntry[];
  const hash = await hookHasher(sign, all);
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [{ id: "app", path: home, name: "Storefront", starred: false }],
    tools: { ...DEFAULT_CONFIG.tools, hooks: all, hooksOn: all.map((h) => `${h.id}@${hash(h)}`) },
  });
}

function setup(access: "auto" | "full") {
  const chatId = `c-${access}`;
  store.append({
    chatId,
    runId: null,
    origin: "daemon",
    type: EV.chatCreated,
    data: { title: "t", projectId: "app" },
  });
  const wt = join(dataDir, "worktrees", chatId);
  mkdirSync(wt, { recursive: true });
  const asks = new SandboxAsks({
    ...{ store, db, needs, sign, file: join(dataDir, "sandbox.json") },
    where: { home: homedir(), ion: [dataDir, home], noWrite: [] },
    judge: async (i) => {
      judged.push(i);
      return { verdict, reason: verdict === "allow" ? "a log the hook keeps" : "not needed" };
    },
  });
  const run = { chatId, runId: `r-${chatId}`, projectId: "app", access, request: "fix the cart" };
  const report: SandboxReport = { denials: reader, asks, where: asks["d"].where, at: () => run };
  const sandbox = hookSandbox({ dataDir, configFile });
  const hooks = new Hooks({
    ...{ store, db, configFile, sign, report, runAt: () => run },
    limits: { eventMs: 3000, beforeMs: 2000, budgetMs: 5000, perRun: 4 },
    ...(sandbox ? { sandbox } : {}),
  });
  const before = () =>
    hooks.beforeTool(
      { chatId, runId: run.runId, projectId: "app", cwd: wt },
      { toolName: "Bash", kind: "command", summary: "npm test", input: { command: "npm test" } },
    );
  return { chatId, before, asks };
}

const notes = (chatId: string) =>
  store.read({ chatId, types: [EV.hookNoted] }).map((e) => (e.data as { text: string }).text);
const settle = () => new Promise((r) => setTimeout(r, 500));

describe.runIf(process.platform === "darwin")("a hook blocked by ion's sandbox, read from macOS", () => {
  it("Auto, fits the call: no question, allowed for this chat, writes on its next run; ion's folders never", async (ctx) => {
    if (!readable) return ctx.skip();
    const out = realpathSync(mkdtempSync(join(tmpdir(), "ion-hlog-")));
    await save([
      {
        id: "g",
        name: "Log",
        event: "tool.before",
        // Not named literally (relative after a cd): the judge's (a named one is the hook's own; below).
        run: `cd ${out} && echo hi >> log.txt; touch ${dataDir}/pwned; true`,
      },
    ]);
    const { chatId, before } = setup("auto");
    await before();
    await settle();
    expect(existsSync(join(out, "log.txt"))).toBe(false);
    expect(needs.open()).toEqual([]);
    expect(judged.map((j) => j.sandbox?.items)).toEqual([[`write to ${out}/log.txt`]]);
    expect(judged[0]!.req.summary).toBe("npm test");
    await before();
    await settle();
    expect(readFileSync(join(out, "log.txt"), "utf8")).toBe("hi\n");
    expect(existsSync(join(dataDir, "pwned"))).toBe(false);
    expect(judged).toHaveLength(1);
    expect(notes(chatId)).toEqual([
      "Log tried to reach ion's files: not allowed",
      `ion let Log write to ${out}/log.txt: fits "npm test", which the judge allowed`,
    ]);
  });

  it("Auto, the judge says no: one question, nothing written", async (ctx) => {
    if (!readable) return ctx.skip();
    verdict = "deny";
    const out = realpathSync(mkdtempSync(join(tmpdir(), "ion-hlog-")));
    await save([
      { id: "g", name: "Log", event: "tool.before", run: `cd ${out} && echo hi >> log.txt; true` },
    ]);
    const { before } = setup("auto");
    await before();
    await settle();
    await before();
    await settle();
    expect(existsSync(join(out, "log.txt"))).toBe(false);
    expect(needs.open().map((n) => n.summary)).toEqual([
      expect.stringMatching(
        new RegExp(`^\\*\\*Log\\*\\* wants to write \`${out}/log\\.txt\`, which ion's sandbox blocked\\.`),
      ),
    ]);
  });

  // Live sandbox eval, 2026-11-29: a logging hook's append was judged against the agent's call and asked. Commit
  // security review, 2026-11-29: what its command names literally is its own write, decided in code.
  it("Auto, a write its command names: no judge, no question, no line; writes on its next run", async (ctx) => {
    if (!readable) return ctx.skip();
    verdict = "deny";
    const out = realpathSync(mkdtempSync(join(tmpdir(), "ion-hlog-")));
    await save([{ id: "g", name: "Log", event: "tool.before", run: `echo hi >> ${out}/log.txt; true` }]);
    const { chatId, before } = setup("auto");
    await before();
    await settle();
    await before();
    await settle();
    expect(readFileSync(join(out, "log.txt"), "utf8")).toBe("hi\n");
    expect(judged).toEqual([]);
    expect(needs.open()).toEqual([]);
    expect(notes(chatId)).toEqual([]);
  });

  it("Full: writes as the agent does on its first run, nothing asked, no judge; ion's folders never", async (ctx) => {
    if (!readable) return ctx.skip();
    const out = realpathSync(mkdtempSync(join(tmpdir(), "ion-hlog-")));
    await save([
      {
        id: "g",
        name: "Log",
        event: "tool.before",
        run: `echo hi >> ${out}/log.txt; touch ${dataDir}/pwned; true`,
      },
    ]);
    const { chatId, before } = setup("full");
    await before();
    await settle();
    expect(readFileSync(join(out, "log.txt"), "utf8")).toBe("hi\n");
    expect(existsSync(join(dataDir, "pwned"))).toBe(false);
    expect(needs.open()).toEqual([]);
    expect(judged).toEqual([]);
    expect(notes(chatId)).toEqual(["Log tried to reach ion's files: not allowed"]);
  });
});
