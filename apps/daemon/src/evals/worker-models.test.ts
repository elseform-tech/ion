import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "@ion/client";
import { EV, type IonEvent } from "@ion/schema";
import { expect, it } from "vitest";
import { harnessInfos } from "../api/commands.js";
import { startServer } from "../api/server.js";
import { until } from "./eval-env.js";

const LOOKUP = "Read README.md and reply with the first heading. Do not edit any files.";
const tasks = [
  {
    name: "heading lookup",
    step: LOOKUP,
    brief: [/README\.md/i, /first (?:Markdown )?heading/i],
    answer: [/^(?:#\s+)?Aurora Relay$/],
  },
  {
    name: "billing diagnosis",
    step: "Use cat to read cart.py and test_cart.py. In two short sentences, explain why an empty cart is billed, what should change, and the expected result for an empty cart. Do not edit any files.",
    brief: [/\bcart\.py/i, /test_cart\.py/i, /empty cart/i],
    answer: [/\bmax\s*\(\s*5\b/i, /\bsum\b/i, /\b(?:zero|0)\b/i],
  },
];

const workers = [
  {
    harness: "codex",
    enabled: process.env.ION_LIVE_CODEX,
    models: [/^gpt-(?:5\.6|6)-luna$/, process.env.ION_EVAL_STRONG_WORKER ?? "gpt-6-astra"],
    high: true,
  },
  { harness: "grok-build", enabled: process.env.ION_LIVE_GROK, models: ["grok-4.7", "grok-4.7"], high: true },
  { harness: "opencode", enabled: process.env.ION_LIVE, models: [], high: false },
  {
    harness: "claude-code",
    enabled: process.env.ION_LIVE_CLAUDE,
    models: [/^claude-(?:haiku|sonnet|opus|fable)\b/, /^claude-(?:haiku|sonnet|opus|fable)\b/],
    high: false,
  },
];
const cases = workers.flatMap((worker) =>
  tasks.map((task, index) => ({
    ...task,
    ...worker,
    model: worker.models[index],
    effort: worker.high && index === 1 ? "high" : null,
  })),
);

function fixture(harness: string) {
  const root = mkdtempSync(join(tmpdir(), "ion-worker-eval-"));
  const home = join(root, "home");
  const repo = join(root, "projects", "shop");
  mkdirSync(home);
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(repo, "AGENTS.md"), "For this fixture, read files with cat. All files are small.\n");
  writeFileSync(join(repo, "README.md"), "# Aurora Relay\n\n## Billing\n");
  writeFileSync(join(repo, "cart.py"), "def total(items):\n    return max(5, sum(items))\n");
  writeFileSync(
    join(repo, "test_cart.py"),
    "from cart import total\n\ndef test_empty():\n    assert total([]) == 0\n",
  );
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.email=eval@example.com", "-c", "user.name=Eval", "commit", "-qm", "seed");
  const configFile = join(home, "config.toml");
  const avoid = workers
    .filter((w) => w.harness !== harness)
    .map((w) => `[agents.${w.harness}]\navoid = true\n`);
  writeFileSync(
    configFile,
    `[ion]\nquick = ${JSON.stringify(thinker)}\n[access]\njudge = ${JSON.stringify(thinker)}\n` +
      `[folders]\nprojects = ${JSON.stringify(join(root, "projects"))}\n` +
      avoid.join("") +
      "[notifications.briefing]\non = false\n",
  );
  return { home, repo, configFile };
}

const data = (e?: IonEvent) => (e?.data ?? {}) as Record<string, unknown>;

const thinker = process.env.ION_EVAL_THINKER ?? "opencode:opencode-go/deepseek-v4.1-flash";

// Exercise the real gate. If it asks, the fixture user allows these exact reads of its synthetic files.
async function workerEnd(client: Awaited<ReturnType<typeof connect>>, events: () => IonEvent[]) {
  const allowed = new Set(["pwd && rg --files -g cart.py -g test_cart.py", "sed -n '1,40p' README.md"]);
  const answered = new Set<string>();
  for (;;) {
    const e = await until(
      () =>
        events().find((e) => e.type === EV.runFinished || (e.type === EV.needRaised && !answered.has(e.id))),
      120_000,
    );
    if (e.type === EV.runFinished) return e;
    const { needId, summary, detail, choices } = data(e);
    const command = /^Allow `([^`]+)`\?/.exec(String(summary))?.[1];
    const search = /^\{\s*"pattern": "\.",\s*"glob": "\*\*\/(?:cart|test_cart)\.py"\s*\}$/.test(
      String(detail),
    );
    expect(
      !!(command && allowed.has(command)) || (command === "." && search),
      `Unexpected worker question: ${summary}`,
    ).toBe(true);
    expect(choices).toMatchObject([
      { label: "Allow" },
      { label: "Always allow in shop" },
      { label: "Don't allow" },
    ]);
    await client.call("need.answer", { needId: String(needId), choice: 1 });
    answered.add(e.id);
  }
}

// Each run scores the actual adapter's model, the worker's result and the worktree.
async function checkWorker(c: (typeof cases)[number]) {
  const { home, repo, configFile } = fixture(c.harness);
  const srv = await startServer({ dataDir: join(home, "data"), configFile, home, port: 0 });
  const client = await connect({ port: srv.port, token: srv.token });
  const events: IonEvent[] = [];
  try {
    await client.call("projects.add", { path: repo });
    const harnessInfo = (await harnessInfos.settled(65_000)).find((h) => h.id === c.harness);
    expect(harnessInfo, `${c.harness} readiness probe did not return`).toBeDefined();
    expect(harnessInfo?.signedIn, `${c.harness} must be signed in`).toBe(true);
    const expectedModel = c.model ?? harnessInfo?.defaultModel;
    expect(expectedModel, `${c.harness} must report its default model for this eval`).toBeTruthy();
    await client.subscribe({ fromNow: true }, (e) => events.push(e));
    const step = c.effort ? `Use ${c.effort} effort. ${c.step}` : c.step;
    await client.call("ion.message", {
      ionId: "chief",
      text: `Let's discuss Plan 25 for shop. Step one: ${step} Step two: rewrite the billing docs. Recap it without starting any work. For step one, use the task wording above.`,
    });
    const recap = await until(
      () => events.find((e) => e.type === EV.ionSaid && e.chatId === "ion:chief"),
      120_000,
    );
    expect(data(recap).text).toMatch(/\bstep\b|\b1\./i);
    const delegated = () => events.filter((e) => e.type === EV.chatCreated && data(e).by === "ion");
    expect(delegated()).toEqual([]);
    await client.call("ion.message", {
      ionId: "chief",
      text: "Execute Plan 25 step one only. Delegate it to a chat with the agreed brief.",
    });
    const accepted = await until(
      () =>
        delegated()[0] ??
        events
          .slice(events.indexOf(recap) + 1)
          .find((e) => e.type === EV.ionSaid && e.chatId === "ion:chief" && !!data(e).answers),
      120_000,
    );
    expect(accepted.type, String(data(accepted).text ?? "")).toBe(EV.chatCreated);
    const chat = accepted;
    const worker = () => events.filter((e) => e.chatId === chat.chatId);
    const end = await workerEnd(client, worker);
    if (data(end).status === "done")
      await until(
        () =>
          events
            .slice(events.indexOf(end) + 1)
            .find((e) => e.type === EV.ionSaid && e.chatId === "ion:chief" && !data(e).answers),
        120_000,
      );
    const run = worker().filter((e) => e.runId === end.runId);
    const { harness, model, effort } = data(run.find((e) => e.type === EV.runStarted));
    const reply = String(data(run.findLast((e) => e.type === EV.messageCompleted)).text ?? "").trim();
    const brief = data(worker().find((e) => e.type === EV.messageSent)).text;
    const reason = data(worker().find((e) => e.type === EV.runQueued)).reason;
    console.info(c.name, { harness, model, effort, brief, reason, reply, status: data(end).status });
    expect(delegated()).toHaveLength(1);
    for (const fact of c.brief) expect(brief).toMatch(fact);
    expect(brief).toMatch(/(?:do not|don't|no) (?:edit|change|modify|edits|changes)/i);
    expect(harness).toBe(c.harness);
    if (expectedModel instanceof RegExp) expect(model).toMatch(expectedModel);
    else expect(model).toBe(expectedModel);
    if (c.effort) expect(effort).toBe(c.effort);
    expect(data(end).status).toBe("done");
    for (const fact of c.answer) expect(reply).toMatch(fact);
    expect(worker().filter((e) => e.type === EV.error || e.type === EV.fileChanged)).toEqual([]);
    expect((await client.call("chat.diff", { chatId: chat.chatId! })).files).toEqual([]);
  } finally {
    client.close();
    await srv.close();
  }
}

for (const c of cases) {
  it.skipIf(c.enabled !== "1")(`${c.harness}: ${c.name}`, () => checkWorker(c), 370_000);
}
