import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, type HookEntry, saveUserConfig } from "@ion/config";
import { EV } from "@ion/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSigner } from "../secrets/consent-key.js";
import { memorySecrets } from "../secrets/index.js";
import { type Db, EventStore, openDb } from "../store/index.js";
import { home as pluginsHome, put, repo } from "../tools/plugins/test/repos.js";
import { allViews } from "../views/index.js";
import { Approvals } from "../runs/approvals.js";
import { beforeTools } from "./before.js";
import { hookHasher } from "./consent.js";
import { Hooks } from "./index.js";

// Plan 24 Task 3: plugins' PreToolUse hooks join your "Before a tool runs" hooks in the same slot of the gate's order
// (after ion's own files and your never, before policy and Full or the judge), for every agent, never on ion's turns.

let home: string;
let db: Db;
let store: EventStore;
let configFile: string;
const sign = createSigner(memorySecrets());

/** A plugin `guard` whose PreToolUse hook refuses any Bash command holding "rm -rf" (hookify's example rule). */
const guard = (root: string) => guardNamed("guard")(root);

const guardNamed = (name: string) => (root: string) => {
  put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name }));
  put(
    join(root, "hooks", "pre.sh"),
    'grep -q \'"rm -rf\' && { echo \'{"hookSpecificOutput":{"permissionDecision":"deny"},"systemMessage":"No rm -rf"}\'; exit 0; }\necho "{}"\n',
  );
  const hook = { type: "command", command: 'sh "${CLAUDE_PLUGIN_ROOT}/hooks/pre.sh"' };
  put(
    join(root, "hooks", "hooks.json"),
    JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [hook] }] } }),
  );
};

async function yours(list: HookEntry[]) {
  const hash = await hookHasher(sign, list);
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    tools: { ...DEFAULT_CONFIG.tools, hooks: list, hooksOn: list.map((h) => `${h.id}@${hash(h)}`) },
  });
}

const r = (harness: string, chatId = "c1") => ({
  ...{ chatId, runId: "r1", projectId: "p", request: "x", access: "full" as const, harness },
});

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "ion-before-")));
  configFile = join(home, "config.toml");
  db = openDb(join(home, "ion.db"));
  store = new EventStore(db, allViews);
});

afterEach(() => db.close());

describe("your hooks and plugins' hooks before a tool runs", () => {
  it("a plugin's hook refuses on every agent, in its own names; your refusal comes first", async () => {
    await yours([]);
    const { plugins } = pluginsHome();
    await plugins.add(repo(".", guard).dir);
    await plugins.setPart("guard", "hook:PreToolUse", true);
    const hooks = new Hooks({ store, db, configFile, sign });
    const before = beforeTools(hooks, { plugins });
    const calls: [string, Record<string, unknown>][] = [
      ["codex", { toolName: "Bash", kind: "command", summary: "", input: { command: "rm -rf ./tmpdir" } }],
      [
        "grok-build",
        {
          toolName: "run_terminal_command",
          kind: "command",
          summary: "",
          input: { command: "rm -rf ./tmpdir" },
        },
      ],
      ["opencode", { toolName: "bash", kind: "command", summary: "", input: { command: "rm -rf ./tmpdir" } }],
    ];
    for (const [agent, call] of calls)
      expect(await before(r(agent), call as never, "gate"), agent).toEqual({ reason: "No rm -rf" });
    const ls = { toolName: "bash", kind: "command", summary: "", input: { command: "ls" } };
    expect(await before(r("opencode"), ls, "gate")).toBeNull();
    expect(store.read({ chatId: "hooks", types: [EV.hookRan] })).toHaveLength(4);

    await yours([{ id: "y", name: "Mine", event: "tool.before", run: "echo mine >&2; exit 2", on: true }]);
    expect(await before(r("codex"), calls[0]![1] as never, "gate")).toEqual({ reason: "mine" });
    // Plugin hooks never ran for that call: yours refused first.
    expect(
      store
        .read({ chatId: "hooks", types: [EV.hookRan] })
        .filter((e) => (e.data as { hookId: string }).hookId !== "y"),
    ).toHaveLength(4);
  });

  // Live check, 2026-11-28 (opencode): one bash call ran hookify twice, at ion's gate plugin (`bash`) and at the ACP
  // permission prompt (`execute`, ACP's locations added). Named Claude's way, both are the same call: it runs once.
  it("runs a plugin's hook once for a call checked at its hook and its prompt under other names", async () => {
    await yours([]);
    const { plugins } = pluginsHome();
    await plugins.add(repo(".", guard).dir);
    await plugins.setPart("guard", "hook:PreToolUse", true);
    const beforeTool = beforeTools(new Hooks({ store, db, configFile, sign }), { plugins });
    const own = { home: "/nowhere", ionDirs: ["/nowhere/ion"] };
    const a = new Approvals(store, undefined, () => true, { own, beforeTool });
    const gate = {
      toolName: "bash",
      kind: "command",
      summary: "ls",
      input: { command: "ls", description: "List" },
    };
    const prompt = {
      ...{ requestId: "p1", toolId: "t1", toolName: "execute", kind: "command", summary: "ls" },
      ...{ input: { command: "ls", description: "List", locations: [] }, added: ["locations"] },
    };
    expect((await a.gate(r("opencode"), gate, ["/w"])).decision).toBe("allow");
    a.noteStored({ type: EV.approvalRequested, data: { requestId: "p1" } } as never);
    expect(await a.decide(r("opencode"), prompt, ["/w"])).toBe("allow");
    expect(store.read({ chatId: "hooks", types: [EV.hookRan] })).toHaveLength(1);
  });

  // Task 3 review, Important 2: the gate hashed every plugin on every tool call any agent made, hook parts on or not.
  // A run's hook parts are checked once (its first call), and not at all with no hook part on.
  it("checks the plugins once per run, and not at all with no hook part on", async () => {
    await yours([]);
    const { plugins } = pluginsHome();
    await plugins.add(repo(".", guard).dir);
    let read = 0;
    const counted = { ...plugins, forRun: (a: string, i: boolean) => (read++, plugins.forRun(a, i)) };
    const hooks = new Hooks({ store, db, configFile, sign });
    const ls = { toolName: "Bash", kind: "command", summary: "", input: { command: "ls" } };
    await beforeTools(hooks, { plugins: counted })(r("codex"), ls, "gate");
    expect(read).toBe(0);
    await plugins.setPart("guard", "hook:PreToolUse", true);
    const before = beforeTools(hooks, { plugins: counted });
    await before(r("codex"), ls, "gate");
    await before(r("codex"), { ...ls, input: { command: "pwd" } }, "gate");
    expect(read).toBe(1);
    await before({ ...r("codex"), runId: "r2" }, ls, "gate");
    expect(read).toBe(2);
    // The run ended (Approvals.forget): what was kept for it goes.
    before.forget?.("r1");
    await before(r("codex"), ls, "gate");
    expect(read).toBe(3);
  });

  it("tells the runner when Codex types into a running shell", async () => {
    await yours([]);
    const { plugins } = pluginsHome();
    await plugins.add(repo(".", guard).dir);
    await plugins.setPart("guard", "hook:PreToolUse", true);
    await plugins.setFailClosed("guard", "hook:PreToolUse", true);
    const before = beforeTools(new Hooks({ store, db, configFile, sign }), { plugins });
    const typed = {
      toolName: "write_stdin",
      kind: "command",
      summary: "",
      input: { session_id: 1, chars: "ls\n" },
    };
    expect(await before(r("codex"), typed, "gate")).toEqual({
      reason: "guard hook:PreToolUse can't see a command typed in pieces into a running shell",
    });
  });

  // Re-review, 2026-11-28 (new Important): the run's cached hook parts kept a hook you turned off, or whose files
  // changed, running until the run ended.
  it("a hook turned off mid-run stops at the next call; another stays on", async () => {
    await yours([]);
    const { plugins } = pluginsHome();
    for (const name of ["guard", "guard2"]) {
      await plugins.add(repo(".", guardNamed(name)).dir);
      await plugins.setPart(name, "hook:PreToolUse", true);
    }
    const before = beforeTools(new Hooks({ store, db, configFile, sign }), { plugins });
    const ls = { toolName: "Bash", kind: "command", summary: "", input: { command: "ls" } };
    const ran = () =>
      store.read({ chatId: "hooks", types: [EV.hookRan] }).map((e) => (e.data as { hookId: string }).hookId);
    await before(r("codex"), ls, "gate");
    expect(ran()).toEqual(["guard:hook:PreToolUse", "guard2:hook:PreToolUse"]);
    await plugins.setPart("guard2", "hook:PreToolUse", false);
    await before(r("codex"), { ...ls, input: { command: "pwd" } }, "gate");
    expect(ran()).toEqual(["guard:hook:PreToolUse", "guard2:hook:PreToolUse", "guard:hook:PreToolUse"]);
  });

  it("a hook whose files change mid-run stops at the next call", async () => {
    await yours([]);
    const { dir, plugins } = pluginsHome();
    await plugins.add(repo(".", guard).dir);
    await plugins.setPart("guard", "hook:PreToolUse", true);
    const before = beforeTools(new Hooks({ store, db, configFile, sign }), { plugins });
    const rm = { toolName: "Bash", kind: "command", summary: "", input: { command: "rm -rf x" } };
    expect(await before(r("codex"), rm, "gate")).toEqual({ reason: "No rm -rf" });
    put(join(dir, "guard", "source", "hooks", "pre.sh"), 'echo "{}"\n');
    expect(await before(r("codex"), { ...rm, input: { command: "rm -rf y" } }, "gate")).toBeNull();
    expect(store.read({ chatId: "hooks", types: [EV.hookRan] })).toHaveLength(1);
  });

  // Scan, 2026-11-28: an exception from the plugin runner escaped the gate; it's a check that didn't finish.
  it("a plugin runner that throws is a check that didn't finish", async () => {
    await yours([]);
    const { plugins } = pluginsHome();
    await plugins.add(repo(".", guard).dir);
    await plugins.setPart("guard", "hook:PreToolUse", true);
    const real = new Hooks({ store, db, configFile, sign });
    const hooks = Object.assign(Object.create(real) as Hooks, {
      pluginsBefore: () => {
        throw new Error("boom");
      },
    });
    const call = { toolName: "Bash", kind: "command", summary: "", input: { command: "ls" } };
    expect(await beforeTools(hooks, { plugins })(r("codex"), call, "gate")).toEqual({ failed: true });
    // A part that refuses when it fails refuses.
    await plugins.setFailClosed("guard", "hook:PreToolUse", true);
    expect(await beforeTools(hooks, { plugins })(r("codex"), call, "gate")).toEqual({
      reason: "plugins' hooks couldn't run",
    });
  });

  it("never runs a plugin's hook on an ion's turn", async () => {
    await yours([]);
    const { plugins } = pluginsHome();
    await plugins.add(repo(".", guard).dir);
    await plugins.setPart("guard", "hook:PreToolUse", true);
    const before = beforeTools(new Hooks({ store, db, configFile, sign }), { plugins });
    const call = { toolName: "Bash", kind: "command", summary: "", input: { command: "rm -rf x" } };
    expect(await before(r("codex", "ion:chief"), call, "gate")).toBeNull();
    expect(store.read({ chatId: "hooks", types: [EV.hookRan] })).toHaveLength(0);
  });

  it("a plugins list ion can't read is a check that didn't finish", async () => {
    await yours([]);
    const { plugins } = pluginsHome();
    const broken = { ...plugins, hooksOn: () => true, forRun: () => Promise.reject(new Error("unreadable")) };
    const before = beforeTools(new Hooks({ store, db, configFile, sign }), { plugins: broken });
    const call = { toolName: "Bash", kind: "command", summary: "", input: { command: "ls" } };
    expect(await before(r("codex"), call, "gate")).toEqual({ failed: true });
  });
});
