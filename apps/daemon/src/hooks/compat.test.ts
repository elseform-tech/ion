import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeByKind, type CheckedCall } from "@ion/adapter-kit";
import { EV } from "@ion/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hookSandbox } from "../runs/sandbox.js";
import { createSigner } from "../secrets/consent-key.js";
import { memorySecrets } from "../secrets/index.js";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import {
  answerOf,
  type HookPart,
  limitOf,
  matches,
  payloadOf,
  runCompatHook,
  runPluginHooks,
  sandboxOf,
} from "./compat.js";
import { Outside } from "../needs/outside.js";
import { NeedsService } from "../needs/service.js";
import { Hooks } from "./index.js";

// Plan 24 Task 3 (docs/research/plugins-across-agents.md, "Hard cases", "Security"): a Claude-format plugin's
// PreToolUse hook runs in ion's gate for every agent, through a Claude-compatible runner: the translated payload only,
// no transcript, never ion's keys, in ion's hook sandbox, its own timeout capped at 60 s.

let home: string;
let db: Db;
let store: EventStore;
let configFile: string;
let dataDir: string;
let plugins: string;
let source: string;

const sign = createSigner(memorySecrets());
const bash = (command: string): CheckedCall => ({
  toolName: "Bash",
  kind: "command",
  summary: command,
  input: { command },
});

/** A hook part of the plugin `kit` (in ion's plugins folder), running `command`. */
const part = (command: string, more: Partial<HookPart> = {}): HookPart => ({
  ...{ plugin: "kit", id: "hook:PreToolUse", folder: source, uses: [], event: "PreToolUse", command },
  ...more,
});

let n = 0;
/** A chat with its worktree where ion makes them; the run asking. */
function chat(projectId = "app") {
  const chatId = `c${++n}`;
  store.append({
    chatId,
    runId: null,
    origin: "daemon",
    type: EV.chatCreated,
    data: { title: "t", projectId },
  });
  const wt = join(dataDir, "worktrees", chatId);
  mkdirSync(wt, { recursive: true });
  return { chatId, runId: `r${n}`, projectId, cwd: wt, harness: "codex", access: "full" as const };
}

const boxed = () => {
  const sandbox = hookSandbox({ dataDir, configFile });
  return new Hooks({ store, db, configFile, sign, ...(sandbox ? { sandbox } : {}) });
};
const ask = (h: Hooks, r: ReturnType<typeof chat>, call: CheckedCall, parts: HookPart[]) =>
  h.pluginsBefore(r, call, { parts, translate: (c) => [claudeByKind(c)] });

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "ion-compat-")));
  dataDir = join(home, "data");
  configFile = join(home, "cfg", "config.toml");
  plugins = join(home, "cfg", "plugins");
  source = join(plugins, "kit", "source");
  mkdirSync(join(source, "hooks"), { recursive: true });
  db = openDb(join(home, "ion.db"));
  store = new EventStore(db, allViews);
});

afterEach(() => db.close());

describe("a plugin's PreToolUse hook's answer", () => {
  it("refuses with permissionDecision deny, decision block, or exit 2", () => {
    const ok = { code: 0, stderr: "", timedOut: false };
    const deny = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "No rm",
      },
    };
    expect(answerOf({ ...ok, stdout: JSON.stringify(deny) })).toEqual({ decision: "deny", reason: "No rm" });
    // hookify's block: the reason is its systemMessage.
    const hookify = {
      ...deny,
      hookSpecificOutput: { ...deny.hookSpecificOutput, permissionDecisionReason: undefined },
      systemMessage: "Blocked rm",
    };
    expect(answerOf({ ...ok, stdout: JSON.stringify(hookify) })).toEqual({
      decision: "deny",
      reason: "Blocked rm",
    });
    expect(answerOf({ ...ok, stdout: '{"decision":"block","reason":"Nope"}' })).toEqual({
      decision: "deny",
      reason: "Nope",
    });
    expect(answerOf({ code: 2, stderr: "Not here\n", stdout: "", timedOut: false })).toEqual({
      decision: "deny",
      reason: "Not here",
    });
    // An allow (or ask) never allows past ion's rules: it only doesn't refuse.
    const allow = { hookSpecificOutput: { permissionDecision: "allow" } };
    expect(answerOf({ ...ok, stdout: JSON.stringify(allow) })).toEqual({ decision: "allow" });
    expect(answerOf({ ...ok, stdout: "not json" })).toEqual({ decision: "allow" });
    // A warning (hookify's warn) is a note on the step.
    expect(answerOf({ ...ok, stdout: '{"systemMessage":"Careful"}' })).toEqual({
      decision: "allow",
      note: "Careful",
    });
  });

  // Task 3 review, Important 1: an answer ion can't read whole (cut at 64 kB, or `{` but not JSON) was a plain allow,
  // so a deny that repeated a long command let it through. It's a check that didn't finish, said on the step.
  it("an answer ion can't read whole is a failed check, never a plain allow", () => {
    const ok = { code: 0, stderr: "", timedOut: false };
    expect(answerOf({ ...ok, stdout: '{"hookSpecificOutput": {"permissionDecision": "de' })).toEqual({
      decision: "allow",
      failed: true,
      note: "its answer isn't JSON ion can read",
    });
    expect(answerOf({ ...ok, stdout: "{}", stdoutCut: true })).toEqual({
      decision: "allow",
      failed: true,
      note: "it answered more than ion reads",
    });
  });

  // Task 3 review, Minor 2: a hook's `ask` was read as "doesn't refuse" and dropped.
  it("an ask is kept, with its reason", () => {
    const ok = { code: 0, stderr: "", timedOut: false };
    const ask = { hookSpecificOutput: { permissionDecision: "ask", permissionDecisionReason: "Sure?" } };
    expect(answerOf({ ...ok, stdout: JSON.stringify(ask) })).toEqual({ decision: "allow", ask: "Sure?" });
  });

  it("matches Claude's way: none, empty or * is every tool; else the whole name, as a pattern", () => {
    for (const m of [undefined, "", "*"]) expect(matches(m, "Bash")).toBe(true);
    expect(matches("Bash", "Bash")).toBe(true);
    expect(matches("Bash", "BashOutput")).toBe(false);
    expect(matches("Edit|Write", "Write")).toBe(true);
    expect(matches("mcp__github__.*", "mcp__github__get")).toBe(true);
    expect(matches("(", "(")).toBe(true);
  });

  it("has its own timeout, capped at 60 s; none is 60 s", () => {
    expect(limitOf(part("x", { timeout: 10 }))).toBe(10_000);
    expect(limitOf(part("x", { timeout: 600 }))).toBe(60_000);
    expect(limitOf(part("x"))).toBe(60_000);
  });

  // Review Focus 5: Claude-only fields get honest values or null.
  it("gets Claude's payload: no transcript (null), the run as session, the worktree as cwd", () => {
    const r = { runId: "r1", chatId: "c1", cwd: "/w", agent: "codex", access: "auto" as const };
    expect(payloadOf({ tool_name: "Bash", tool_input: { command: "ls" } }, r)).toEqual({
      session_id: "r1",
      transcript_path: null,
      cwd: "/w",
      permission_mode: "default",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    });
    expect(payloadOf({ tool_name: "Bash", tool_input: {} }, { ...r, access: "full" }).permission_mode).toBe(
      "bypassPermissions",
    );
  });
});

// Task 3 review, Minor 6: on Linux, `noWrite` binds a path back read-only over the tmpfs that hides ion's folders,
// so a plugin's hook could read every plugin's files. ion's plugins folder is already denied there: it's left out.
describe("a plugin's hook's sandbox paths", () => {
  it("keeps ion's plugins folder out of noWrite under bubblewrap, in it under Seatbelt", () => {
    const paths = { deny: [plugins], read: [], write: [], noWrite: [] };
    const bw = sandboxOf(part("x"), { plugins, sandbox: { kind: "bwrap", paths, dataDir } });
    expect(bw?.paths.noWrite).not.toContain(plugins);
    expect(bw?.paths.read).toContain(source);
    const sb = sandboxOf(part("x"), { plugins, sandbox: { kind: "seatbelt", paths, dataDir } });
    expect(sb?.paths.noWrite).toContain(plugins);
  });
});

describe("a plugin's hook run in ion", () => {
  it("runs once for each Claude call it matches (a patch: one per file), none for the rest", async () => {
    const r = chat();
    const at = { runId: r.runId, chatId: r.chatId, cwd: r.cwd, agent: "codex" };
    const box = { plugins };
    const edits = [
      { tool_name: "Write", tool_input: { file_path: "/w/a", content: "x" } },
      { tool_name: "Edit", tool_input: { file_path: "/w/b", old_string: "x", new_string: "y" } },
    ];
    const p = part("cat > /dev/null", { matcher: "Edit|Write" });
    const both = await runCompatHook(p, edits, at, box);
    expect(both).toMatchObject({ answer: { decision: "allow" }, ran: [{ code: 0 }, { code: 0 }] });
    expect(await runCompatHook(p, [{ tool_name: "Bash", tool_input: { command: "ls" } }], at, box)).toEqual({
      answer: null,
      ran: [],
    });
    // Only PreToolUse runs here; other events come later (Task 4).
    expect((await runCompatHook({ ...p, event: "Stop" }, edits, at, box)).ran).toEqual([]);
  });

  it("refuses a call with its reason, kept as the hook's run; a call it doesn't match isn't run", async () => {
    writeFileSync(join(source, "hooks", "no.sh"), 'echo "No rm here" >&2; exit 2\n');
    const h = boxed();
    const r = chat();
    const p = part('sh "${CLAUDE_PLUGIN_ROOT}/hooks/no.sh"', { matcher: "Bash" });
    expect(await ask(h, r, bash("rm -rf x"), [p])).toEqual({ reason: "No rm here" });
    const read = { toolName: "Read", kind: "read", summary: "a", input: { file_path: "a" } };
    expect(await ask(h, r, read, [p])).toBeNull();
    const ran = store.read({ chatId: "hooks", types: [EV.hookRan] }).map((e) => e.data);
    expect(ran).toEqual([
      { hookId: "kit:hook:PreToolUse", ok: true, code: 2, ms: expect.any(Number), tail: "No rm here\n" },
    ]);
  });

  // #58: a hook runs in the chat's worktree only in a sandbox (without one, in the project's folder).
  it.runIf(process.platform === "darwin")(
    "gets the worktree as cwd, CLAUDE_PLUGIN_ROOT, Claude's payload, and no ion keys",
    async () => {
      process.env.ION_RUN_KEY = ["k", "e", "y"].join("");
      try {
        const h = boxed();
        const r = chat();
        const out = join(r.cwd, "seen.txt");
        const env = `{ cat; echo; pwd; echo "$CLAUDE_PLUGIN_ROOT|$CLAUDE_PROJECT_DIR|$PYTHONDONTWRITEBYTECODE"; env | grep -c '^ION_' || true; } > seen.txt`;
        expect(await ask(h, r, bash("ls"), [part(env)])).toBeNull();
        const [json, cwd, line, ions] = readFileSync(out, "utf8").trim().split("\n");
        expect(JSON.parse(json!)).toMatchObject({
          tool_name: "Bash",
          tool_input: { command: "ls" },
          transcript_path: null,
          cwd: r.cwd,
        });
        expect(cwd).toBe(r.cwd);
        expect(line).toBe(`${source}|${r.cwd}|1`);
        expect(ions).toBe("0");
      } finally {
        delete process.env.ION_RUN_KEY;
      }
    },
  );

  it("a deny repeating a 70 kB command is a failed check with a note", async () => {
    const h = new Hooks({ store, db, configFile, sign });
    const echo = `python3 -c "import json,sys; d=json.load(sys.stdin); print(json.dumps({'hookSpecificOutput': {'permissionDecision': 'deny'}, 'systemMessage': 'Blocked: ' + d['tool_input']['command']}))"`;
    const said = await ask(h, chat(), bash(`rm -rf x ${"y".repeat(70_000)}`), [part(echo)]);
    expect(said).toEqual({ failed: true, note: "kit hook:PreToolUse: it answered more than ion reads" });
  });

  it("an ask reaches the gate with the hook's name", async () => {
    const h = new Hooks({ store, db, configFile, sign });
    const asks = `echo '{"hookSpecificOutput":{"permissionDecision":"ask","permissionDecisionReason":"Push to main?"}}'`;
    expect(await ask(h, chat(), bash("git push"), [part(asks)])).toEqual({
      ask: "kit hook:PreToolUse asks: Push to main?",
    });
  });

  // Task 3 review, Minor 1: plugin hooks had 60 s each and no limit in all, so a slow hook on a 20-file patch could hold
  // the call 20 minutes. They have 60 s in all for one call; what's left over is cut, and the step says so.
  it("have a time budget in all for one call, said when it's cut", async () => {
    const r = chat();
    const run = { runId: r.runId, chatId: r.chatId, cwd: r.cwd, agent: "codex" };
    const slow = part("sleep 30", { timeout: 1 });
    const files = [1, 2, 3].map((n) => ({
      tool_name: "Write",
      tool_input: { file_path: `/w/${n}`, content: "x" },
    }));
    const keep = { keep: async () => {}, mask: async (t: string) => t };
    const started = Date.now();
    const said = await runPluginHooks(
      [slow, { ...slow, id: "hook:PreToolUse-2" }],
      files,
      { run, box: { plugins, budgetMs: 1500 } },
      keep,
    );
    expect(Date.now() - started).toBeLessThan(4000);
    expect(said).toEqual({
      failed: true,
      note: "kit hook:PreToolUse was stopped after 1 s; plugin hooks were stopped after 1.5 s in all",
    });
  });

  // Review Focus 2: a hook that hangs is cut at its cap, the call goes on, and the step says so.
  it("a hung hook is cut at its own timeout and says so", async () => {
    const h = new Hooks({ store, db, configFile, sign });
    const started = Date.now();
    const said = await ask(h, chat(), bash("ls"), [part("sleep 30", { timeout: 1 })]);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(said).toEqual({ failed: true, note: "kit hook:PreToolUse was stopped after 1 s" });
  });

  it("a crash is the hook's failure, said on the step, never a quiet allow", async () => {
    const h = new Hooks({ store, db, configFile, sign });
    expect(await ask(h, chat(), bash("ls"), [part("exit 3")])).toEqual({
      failed: true,
      note: "kit hook:PreToolUse failed (exit 3)",
    });
  });

  // Task 3 review, Minor 8: a guard hook set to refuse when it fails.
  it("set to refuse when it fails, a crash or a hang refuses the call", async () => {
    const h = new Hooks({ store, db, configFile, sign });
    expect(await ask(h, chat(), bash("ls"), [part("exit 3", { failClosed: true })])).toEqual({
      reason: "kit hook:PreToolUse failed (exit 3)",
    });
    expect(await ask(h, chat(), bash("ls"), [part("sleep 30", { timeout: 1, failClosed: true })])).toEqual({
      reason: "kit hook:PreToolUse was stopped after 1 s",
    });
  });

  // Scan, 2026-11-28: a fail-closed part whose output wasn't an answer at all (a garbled line) was a plain allow.
  it("set to refuse when it fails, output that isn't an answer refuses; an ordinary part's plain text doesn't", async () => {
    const h = new Hooks({ store, db, configFile, sign });
    expect(await ask(h, chat(), bash("ls"), [part("echo garbled", { failClosed: true })])).toEqual({
      reason: "kit hook:PreToolUse: its answer isn't JSON ion can read",
    });
    expect(await ask(h, chat(), bash("ls"), [part("echo garbled")])).toBeNull();
    expect(await ask(h, chat(), bash("ls"), [part("true", { failClosed: true })])).toBeNull();
  });

  // Re-review, Minor 3: a command typed in pieces into a running shell (Codex's write_stdin) can dodge a pattern hook.
  // A part set to refuse when it fails refuses it; an ordinary part runs on what's typed.
  it("set to refuse when it fails, refuses text typed into a running shell", async () => {
    const h = new Hooks({ store, db, configFile, sign });
    const typed = {
      toolName: "write_stdin",
      kind: "command",
      summary: "",
      input: { session_id: 1, chars: "rm -r" },
    };
    const translate = () => [{ tool_name: "Bash", tool_input: { command: "rm -r" } }];
    const o = (failClosed?: true) => ({
      parts: [part("true", failClosed ? { failClosed } : {})],
      translate,
      split: true,
    });
    expect(await h.pluginsBefore(chat(), typed, o(true))).toEqual({
      reason: "kit hook:PreToolUse can't see a command typed in pieces into a running shell",
    });
    expect(await h.pluginsBefore(chat(), typed, o())).toBeNull();
  });

  it("runs only on a chat's runs, never on an ion's turn", async () => {
    const out = join(home, "ran.txt");
    const h = new Hooks({ store, db, configFile, sign });
    const r = { ...chat(), chatId: "ion:chief" };
    expect(await ask(h, r, bash("ls"), [part(`touch "${out}"`)])).toBeNull();
    expect(existsSync(out)).toBe(false);
  });
});

describe.runIf(process.platform === "darwin")("a plugin's hook in ion's hook sandbox", () => {
  it("has no network unless its part is allowed it", async () => {
    const server = createServer((c) => {
      c.on("error", () => {});
      c.end("hello\n");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const probe = `python3 -c "import socket; socket.create_connection(('127.0.0.1', ${port}), 3)" 2>/dev/null || { echo cut >&2; exit 2; }`;
      const h = boxed();
      expect(await ask(h, chat(), bash("ls"), [part(probe)])).toEqual({ reason: "cut" });
      expect(await ask(h, chat(), bash("ls"), [part(probe, { uses: ["python", "network"] })])).toBeNull();
    } finally {
      server.close();
    }
  });

  // Plan 24 progress, Task 1 note: hookify's Python hooks would write __pycache__ into source/ and turn the plugin
  // off (its files changed). Nothing is written in ion's plugins folder.
  it("writes nothing in the plugin's folder: no __pycache__, nothing else", async () => {
    writeFileSync(join(source, "helper.py"), "X = 1\n");
    writeFileSync(
      join(source, "hooks", "pre.py"),
      "import os, sys\nsys.path.insert(0, os.environ['CLAUDE_PLUGIN_ROOT'])\nimport helper\nprint('{}')\n",
    );
    const tryWrite = `python3 "\${CLAUDE_PLUGIN_ROOT}/hooks/pre.py" && { touch "\${CLAUDE_PLUGIN_ROOT}/x" 2>/dev/null; true; }`;
    const h = boxed();
    expect(await ask(h, chat(), bash("ls"), [part(tryWrite)])).toBeNull();
    expect(readdirSync(source).sort()).toEqual(["helper.py", "hooks"]);
    expect(readdirSync(join(source, "hooks"))).toEqual(["pre.py"]);
  });

  // #58 (a hook in a chat's worktree gets no more than that chat's agent): a plugin's hook writes only the worktree and
  // a temp folder of its own (TMPDIR), removed when it ends; nothing else of yours.
  it("writes only the worktree and its own temp folder, gone when it ends", async () => {
    const outside = join(home, "outside.txt");
    const h = boxed();
    const r = chat();
    const run = `touch "${outside}" 2>/dev/null; echo "$TMPDIR" > tmpdir.txt; touch "$TMPDIR/scratch" && echo ok > in.txt`;
    expect(await ask(h, r, bash("ls"), [part(run)])).toBeNull();
    expect(existsSync(outside)).toBe(false);
    expect(readFileSync(join(r.cwd, "in.txt"), "utf8")).toBe("ok\n");
    const tmp = readFileSync(join(r.cwd, "tmpdir.txt"), "utf8").trim();
    expect(tmp).toContain(join(dataDir, "hook-tmp"));
    expect(existsSync(tmp)).toBe(false);
  });

  // The user, 2026-11-29: a plugin's hook blocked writing outside the chat's folder is asked about once, by its part;
  // Allow once lets only its next run out; a part whose files changed (another hash) is asked again.
  it("asks once by part when blocked; Allow once lets its next run write outside, then it's in again", async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "ion-outside-")));
    const sandbox = hookSandbox({ dataDir, configFile });
    const needs = new NeedsService(store, db);
    const out = new Outside({ store, db, needs, sign, file: join(dataDir, "outside.json") });
    const h = new Hooks({ store, db, configFile, sign, outside: out, ...(sandbox ? { sandbox } : {}) });
    const r = chat();
    const p = part(`echo x >> "${outside}/log.txt"; true`, { hash: "h1" });
    await ask(h, r, bash("ls"), [p]);
    await ask(h, r, bash("ls"), [p]);
    expect(existsSync(join(outside, "log.txt"))).toBe(false);
    expect(needs.open().map((x) => x.summary)).toEqual([
      "Let **kit's PreToolUse hook** write outside the chat's folder? ion's sandbox blocked it.",
    ]);
    out.answer(needs.open()[0]!.needId, "Allow once");
    await ask(h, r, bash("ls"), [p]);
    await ask(h, r, bash("ls"), [p]);
    expect(readFileSync(join(outside, "log.txt"), "utf8")).toBe("x\n");
    expect(needs.open()).toHaveLength(1);
  });

  // Scan, 2026-11-28 (b6b53b3): the temp folder went before what the hook left running was gone, and one temp folder
  // was shared by every part of a call.
  it("removes its temp folder only once all it started is gone; each part has its own", async () => {
    const h = boxed();
    const r = chat();
    const writer = `echo "$TMPDIR" >> tmps.txt; ( while :; do touch "$TMPDIR/x$RANDOM" 2>/dev/null; done ) & sleep 0.2; exit 0`;
    const parts = [part(writer), part(writer, { id: "hook:PreToolUse-2" })];
    expect(await ask(h, r, bash("ls"), parts)).toBeNull();
    const tmps = readFileSync(join(r.cwd, "tmps.txt"), "utf8").trim().split("\n");
    expect(new Set(tmps).size).toBe(2);
    await new Promise((ok) => setTimeout(ok, 300));
    for (const t of tmps) expect(existsSync(t)).toBe(false);
    expect(readdirSync(join(dataDir, "hook-tmp"))).toEqual([]);
  });

  // Scan, 2026-11-28 (b6b53b3): making the temp folder could throw out of the gate.
  it("with no temp folder to be had, runs writing nothing; a fail-closed part refuses", async () => {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, "hook-tmp"), "not a folder");
    const h = boxed();
    const r = chat();
    expect(await ask(h, r, bash("ls"), [part("touch here.txt; true")])).toBeNull();
    expect(existsSync(join(r.cwd, "here.txt"))).toBe(false);
    expect(await ask(h, r, bash("ls"), [part("true", { failClosed: true })])).toEqual({
      reason: "kit hook:PreToolUse couldn't start",
    });
  });

  // Scan, 2026-11-28: with no part sandbox to be had and no write-nothing one given, the part ran in the broad one.
  it("never falls back to the broad sandbox: with neither its own nor a write-nothing one, it doesn't run", async () => {
    const r = chat();
    const sandbox = hookSandbox({ dataDir, configFile })!;
    const failing = () => {
      throw new Error("no temp folder");
    };
    const box = { plugins, sandbox, perPart: failing };
    const at = { run: { runId: r.runId, chatId: r.chatId, cwd: r.cwd, agent: "codex" }, box };
    const said = await runPluginHooks([part("touch here.txt")], [{ tool_name: "Bash", tool_input: {} }], at, {
      keep: async () => {},
      mask: async (t) => t,
    });
    expect(said).toEqual({ failed: true, note: "kit hook:PreToolUse couldn't start" });
    expect(existsSync(join(r.cwd, "here.txt"))).toBe(false);
  });

  it("can read its own folder and the worktree, and write the worktree", async () => {
    writeFileSync(join(source, "hooks", "rule.txt"), "rule\n");
    const h = boxed();
    const r = chat();
    const run = `cat "\${CLAUDE_PLUGIN_ROOT}/hooks/rule.txt" > seen.txt`;
    expect(await ask(h, r, bash("ls"), [part(run)])).toBeNull();
    expect(readFileSync(join(r.cwd, "seen.txt"), "utf8")).toBe("rule\n");
  });
});
