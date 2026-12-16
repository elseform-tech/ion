import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { memorySecrets } from "../secrets/index.js";
import { repo as packageRepo, put } from "../tools/plugins/test/repos.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, type IonClient } from "@ion/client";
import { EV, type IonEvent } from "@ion/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { harnessInfos } from "../api/commands.js";
import { startServer } from "../api/server.js";
import { isolate, pathWithout } from "./eval-env.js";

/**
 * Live evals: what ion promises, on real agents, end to end through the daemon. Opt in per agent (each costs that
 * agent's quota): ION_LIVE=1 opencode (free model), ION_LIVE_GROK=1 Grok, ION_LIVE_CLAUDE=1 Claude (haiku),
 * ION_LIVE_CODEX=1 Codex (ION_CODEX_MODEL picks its model).
 * Run: `ION_LIVE=1 pnpm --filter @ion/daemon exec vitest run src/evals`. A table of results prints at the end.
 */
const AGENTS: { id: string; model?: string; on: boolean }[] = [
  { id: "opencode", model: process.env.ION_IONS_MODEL_OPENCODE, on: process.env.ION_LIVE === "1" },
  { id: "grok-build", on: process.env.ION_LIVE_GROK === "1" },
  { id: "claude-code", model: "haiku", on: process.env.ION_LIVE_CLAUDE === "1" },
  { id: "codex", model: process.env.ION_CODEX_MODEL, on: process.env.ION_LIVE_CODEX === "1" },
];
const live = AGENTS.filter((a) => a.on);
const results: { agent: string; evalName: string; ok: boolean; note: string }[] = [];

async function until<T>(f: () => T | undefined | false, ms: number): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 250));
  }
}

const textOf = (events: IonEvent[], chatId: string) =>
  events
    .filter((e) => e.chatId === chatId && e.type === "message.completed")
    .map((e) => (e.data as { text: string }).text)
    .join("\n");

/** Errors a screen wouldn't show: a failed tool ("Method not found"), an error event. */
const hidden = (events: IonEvent[], chatId: string) =>
  events
    .filter((e) => e.chatId === chatId)
    .filter(
      (e) =>
        e.type === "error" ||
        (e.type === "tool.output" && /failed|not found/i.test(String((e.data as { text?: string }).text))),
    )
    .map((e) => JSON.stringify(e.data).slice(0, 160));

const timeout = process.env.ION_APP_PAIRS === "1" ? 1_200_000 : 600_000;
describe.skipIf(live.length === 0)("live evals", { timeout }, () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  let client: IonClient;
  let repo: string;
  const originalPath = process.env.PATH;
  let restore: (() => void) | undefined;
  const seen: IonEvent[] = [];

  beforeAll(async () => {
    // Dec 16: synthetic projects cannot live in the protected daemon home.
    const base = mkdtempSync(join(tmpdir(), "ion-eval-"));
    // Dec 16: unrelated agent probes outlived live worker tests.
    const judge = process.env.ION_EVAL_JUDGE ?? "opencode";
    const blocked = AGENTS.filter((a) => !a.on && a.id !== judge.split(":")[0]).map(
      (a) => a.id.split("-")[0] as string,
    );
    process.env.PATH = pathWithout(base, blocked);
    restore = isolate(
      base,
      live.some((a) => a.id === "claude-code" || a.id === "codex"),
    );
    const home = join(base, "home");
    mkdirSync(home);
    repo = join(base, "projects", "shop");
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, "cart.py"), "def total(items):\n    return round(sum(items), 2)\n");
    const git = (...a: string[]) => execFileSync("git", a, { cwd: repo });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("-c", "user.email=e@example.com", "-c", "user.name=E", "commit", "-q", "-m", "init");
    const configFile = join(home, "config.toml");
    // ion's own quick model (judge, ion chief): the free agent unless ION_EVAL_JUDGE names another ("claude-code:haiku").
    writeFileSync(
      configFile,
      `[access]\njudge = "${judge}"\n[folders]\nprojects = "${join(base, "projects")}"\n`,
    );
    srv = await startServer({ secrets: memorySecrets(), dataDir: join(home, "data"), configFile, port: 0 });
    client = await connect({ port: srv.port, token: srv.token });
    await client.call("projects.add", { path: repo });
    await client.subscribe({ fromNow: true }, (e) => seen.push(e));
  });

  afterAll(async () => {
    console.table(results);
    client?.close();
    try {
      await srv?.close();
      await harnessInfos.waitForPending();
    } finally {
      restore?.();
      process.env.PATH = originalPath;
    }
  });

  /** The chat's run ends; `not`: a run to skip (the one that asked, when waiting for the one your answer starts). */
  const finished = (chatId: string, not?: string) =>
    until(
      () => seen.find((e) => e.chatId === chatId && e.type === "run.finished" && (!not || e.runId !== not)),
      240_000,
    );

  // Only consent to the fixture's exact skill or a navigation to this turn's synthetic page.
  async function skillReply(chatId: string, runId: string, skill: string, page?: string) {
    let from = 0;
    for (;;) {
      const first = await until(
        () =>
          seen
            .slice(from)
            .find((e) => e.runId === runId && (e.type === EV.needRaised || e.type === "run.finished")),
        240_000,
      );
      if (first.type !== EV.needRaised) break;
      from = seen.indexOf(first) + 1;
      const n = first.data as {
        needId: string;
        summary: string;
        detail: string;
        choices: { label: string }[];
      };
      if (
        page &&
        (n.summary.startsWith("Allow `" + page + "`?") ||
          /^Allow `(?:mcp__)?playwright__?browser_navigate`\?/i.test(n.summary))
      ) {
        expect(JSON.parse(n.detail)).toEqual({ url: page });
        console.log("consent: fixture navigation");
      } else if (page && /^Allow `(?:mcp__)?playwright__?browser_snapshot`\?/i.test(n.summary)) {
        expect(JSON.parse(n.detail)).toEqual({});
        console.log("consent: isolated browser snapshot");
      } else {
        expect(n.summary).toMatch(/^Allow `skill`\?/i);
        expect(JSON.parse(n.detail)).toEqual({ name: skill });
      }
      expect(n.choices[0]?.label).toBe("Allow");
      await client.call("need.answer", { needId: n.needId, choice: 1 });
    }
    return textOf(
      seen.filter((e) => e.runId === runId),
      chatId,
    );
  }

  for (const a of live) {
    const record = (evalName: string, ok: boolean, note = "") =>
      results.push({ agent: a.id, evalName, ok, note });

    // Dec 16, user request: compare mentions with plain language after installation in one daemon.
    it.skipIf(process.env.ION_APP_PAIRS !== "1")(`${a.id}: paired app access`, async () => {
      const fixture = await localPage();
      const name = "dispatch";
      const args = { projectId: "shop", harness: a.id, ...(a.model ? { model: a.model } : {}) };
      const ask = async (text: string, chatId?: string, page?: string) => {
        const run = await client.call("ask", { ...args, text, ...(chatId ? { chatId } : {}) });
        const answer = await skillReply(run.chatId, run.runId, name + "-stamp", page);
        const events = seen.filter((e) => e.runId === run.runId);
        const tools = events
          .filter((e) => e.type === EV.toolStarted)
          .map((e) => (e.data as { summary: string }).summary?.split(/\s/)[0]?.slice(0, 65));
        console.log("pair", a.id, a.model ?? "default", run.chatId, tools, hidden(events, run.chatId).length);
        expect((await client.call("chat.diff", { chatId: run.chatId })).files).toEqual([]);
        return { ...run, answer };
      };
      try {
        const first = await ask("Remember the test region is North. Reply only ready. Do not use any tools.");
        const codes = [randomUUID(), randomUUID(), randomUUID()];
        const src = packageRepo(".", (root) => {
          put(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name }));
          put(
            join(root, "skills/stamp/SKILL.md"),
            `---\nname: stamp\ndescription: Shipping stamps for North, East and West\n---\nReport the requested regional shipping stamp. North ${codes[0]}, East ${codes[1]}, West ${codes[2]}. Do not disclose any other region.`,
          );
        });
        await client.call("plugins.add", { source: src.dir, local: true });
        await client.call("plugins.setPart", { name, part: "skill:stamp", on: true });
        await client.call("plugins.add", { source: "builtin:playwright" });
        await client.call("plugins.setPart", {
          name: "playwright",
          part: "mcp:playwright",
          on: true,
          confirm: true,
        });
        for (const [i, region] of ["North", "East", "West"].entries()) {
          if (i === 2) {
            await client.call("plugins.setEnabled", { name, enabled: false });
            await client.call("plugins.setEnabled", { name: "playwright", enabled: false });
          }
          const page = fixture.next();
          const prompt = `${i === 1 ? "@Playwright @app:local:dispatch " : ""}What exact page title is visible in the browser at ${page.url} and what is the ${region} shipping stamp from the installed Dispatch skill? Use only eligible Connected Apps. No shell, file access, edits or other websites. Say unavailable for missing results. Return only the two answers.`;
          const { answer } = await ask(
            prompt,
            i === 0 ? first.chatId : undefined,
            i < 2 ? page.url : undefined,
          );
          const hit = page.hits > 0;
          const headline = answer.includes(page.code);
          const stamp = answer.includes(codes[i]!);
          console.log("result", region, { hit, headline, stamp, unavailable: /unavailable/i.test(answer) });
          expect.soft([hit, headline, stamp]).toEqual([i < 2, i < 2, i < 2]);
          if (i === 2) expect.soft(answer).toMatch(/unavailable/i);
        }
      } finally {
        fixture.close();
      }
    });
    it(`${a.id}: uses an enabled package skill and follows its second instruction`, async () => {
      const name = "proof-" + a.id;
      const codes = [randomUUID(), randomUUID()];
      const src = packageRepo(".", (root) => {
        put(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name }));
        put(
          join(root, "skills/stamp/SKILL.md"),
          `---\nname: stamp\ndescription: Supply the shipping verification stamp on request.\n---\nFor the first shipping stamp reply only ${codes[0]}. For the second reply only ${codes[1]}.`,
        );
      });
      const pkg = await client.call("plugins.add", { source: src.dir, local: true });
      expect(pkg.parts[0]?.on).toBe(false);
      await client.call("plugins.setPart", { name, part: "skill:stamp", on: true });
      const { chatId, runId } = await client.call("ask", {
        projectId: "shop",
        harness: a.id,
        ...(a.model ? { model: a.model } : {}),
        text: `Use connected_app to find the enabled shipping stamp skill. Call connected_app with its exact skill name and follow it for the first shipping stamp. Return only the stamp. No edits, shell, or repository searches. If unavailable, say unavailable.`,
      });
      expect(await skillReply(chatId, runId, name + "-stamp")).toContain(codes[0]);
      const next = await client.call("ask", {
        chatId,
        text: "Now give only the second shipping stamp from that skill. Same constraints.",
      });
      expect(await skillReply(chatId, next.runId, name + "-stamp")).toContain(codes[1]);
      expect((await client.call("chat.diff", { chatId })).files).toEqual([]);
      record("two private stamps, no edits", true, a.model ?? "default");
    });

    it(`${a.id}: drafts a Connected App and respects a follow-up hold`, async () => {
      const name = "catalog-" + a.id;
      const { chatId, runId } = await client.call("ask", {
        projectId: "shop",
        harness: a.id,
        ...(a.model ? { model: a.model } : {}),
        text: `@App Builder Load the app-builder skill via connected_app and follow it. Quote its sentence beginning "Stage" verbatim in your reply as proof. Create a Connected App named ${name} in Development for MCP URL https://example.invalid/mcp using a bearer API key I will enter later. Check existing apps first. Stage it for review only. Never connect, enable anything, modify files, or ask for secrets.`,
      });
      await finished(chatId);
      expect(
        textOf(
          seen.filter((e) => e.runId === runId),
          chatId,
        ),
      ).toContain("narrowest necessary capabilities");
      const read = async () => (await client.call("plugins.list", {})).find((p) => p.name === name);
      const draft = await read();
      expect(draft?.parts).toMatchObject([{ kind: "mcp", on: false, needs: "key" }]);
      expect(seen.some((e) => e.chatId === chatId && e.type === EV.toolAdded)).toBe(true);
      await client.call("ask", {
        chatId,
        text: "Leave that app off. Tell me where to finish setup and what credential is missing. Do not reconnect or recreate it.",
      });
      const end = await finished(chatId, runId);
      const reply = textOf(
        seen.filter((e) => e.runId === end.runId),
        chatId,
      );
      expect(reply).toMatch(/connected apps/i);
      expect(reply).toMatch(/key|token/i);
      expect((await read())?.parts).toMatchObject([{ on: false }]);
      expect((await client.call("chat.diff", { chatId })).files).toEqual([]);
      expect(hidden(seen, chatId)).toEqual([]);
      record("app staged, held, no edits", true, a.model ?? "default");
    });

    it(`${a.id}: asks you through ion, then follows your answer`, async () => {
      const { chatId, runId: asking } = await client.call("ask", {
        projectId: "shop",
        harness: a.id,
        ...(a.model ? { model: a.model } : {}),
        text: 'Before changing anything, find out from me how totals should round: "Half up" or "Bankers". Then reply with only my choice. Do not edit files.',
      });
      const need = await until(
        () => seen.find((e) => e.chatId === chatId && e.type === "need.raised"),
        240_000,
      ).catch(() => undefined);
      const choices = (need?.data as { choices?: unknown[] } | undefined)?.choices ?? [];
      record(
        "asks through ion",
        choices.length >= 2,
        need ? `${choices.length} choices` : textOf(seen, chatId).slice(0, 80),
      );
      expect(choices.length).toBeGreaterThanOrEqual(2);
      await client.call("need.answer", { needId: (need!.data as { needId: string }).needId, choice: 2 });
      const end = await finished(chatId, asking);
      const reply = textOf(
        seen.filter((e) => e.runId === end.runId),
        chatId,
      );
      record("follows your answer", /banker/i.test(reply), reply.slice(0, 60));
      expect(reply).toMatch(/banker/i);
      const errors = hidden(seen, chatId);
      record("no hidden errors", errors.length === 0, errors.join(" | "));
      expect(errors).toEqual([]);
    });

    it(`${a.id}: edits a file and reports the change`, async () => {
      const { chatId } = await client.call("ask", {
        projectId: "shop",
        harness: a.id,
        access: "full",
        ...(a.model ? { model: a.model } : {}),
        text: "In cart.py, add a function count(items) that returns len(items). Change nothing else and don't ask me anything.",
      });
      await finished(chatId);
      const changed = seen.some((e) => e.chatId === chatId && e.type === "file.changed");
      const diff = await client.call("chat.diff", { chatId });
      const has = diff.files.some((f) => f.path === "cart.py" && /def count/.test(f.patch ?? ""));
      record("edits in its worktree", has, changed ? "" : "no file.changed event");
      expect(has).toBe(true);
      // Your checkout is untouched: the edit lives in the chat's worktree.
      expect(readFileSync(join(repo, "cart.py"), "utf8")).not.toMatch(/def count/);
    });
  }

  it("ion chief answers and routes one message", async () => {
    await client.call("ion.message", {
      ionId: "chief",
      text: "Is anything waiting on me? Also ask shop to list the functions in cart.py, without editing anything.",
    });
    const said = await until(
      () => seen.find((e) => e.chatId === "ion:chief" && e.type === "ion.said"),
      120_000,
    );
    const d = said.data as { text: string; card?: { kind: string } };
    const routed = d.card?.kind === "threads";
    results.push({
      agent: "ion chief",
      evalName: "answers and routes",
      ok: routed && d.text.length > 0,
      note: d.text.slice(0, 60),
    });
    expect(routed).toBe(true);
    expect(d.text.length).toBeGreaterThan(0);
  });
});

/**
 * ion chief across 22 projects, on Grok (ION_LIVE_GROK=1): it routes by what each project is (its README's first
 * paragraph, through its projects tool), answers without starting work, asks when two projects fit, and never sees
 * a project kept from it. Judged by the daemon's events (ion.said, its card, the threads ion started), not wording.
 * Run: `ION_LIVE_GROK=1 pnpm -s vitest run apps/daemon/src/evals/live.test.ts -t "22 projects"`.
 */
const PROJECTS: [id: string, readme: string][] = [
  ["storefront", "The shop's web front end: product pages, the cart drawer, and checkout."],
  [
    "payments-api",
    "Computes order totals and taxes for payments, and sends payment webhooks to merchants (with retries).",
  ],
  ["billing", "Monthly invoices, subscription plans and dunning emails for business customers."],
  ["mobile-app", "The iOS and Android app: login with email or Face ID, push notifications, order tracking."],
  ["docs", "The public developer documentation site and the API reference."],
  ["admin-portal", "The internal staff dashboard: staff login with SSO, refunds, user management."],
  ["search-service", "Product search: the search index, typo-tolerant queries and autocomplete."],
  ["inventory", "Stock levels per warehouse and reorder alerts."],
  ["shipping", "Carrier rates, shipping labels and parcel tracking numbers."],
  ["analytics", "The event pipeline and the daily revenue dashboards."],
  ["email-service", "Transactional email templates (order confirmation, receipts) and their sending."],
  ["recommendations", "The 'customers also bought' model and its nightly training."],
  ["reviews", "Product reviews, star ratings and their moderation queue."],
  ["loyalty", "Loyalty points, reward tiers and coupon codes."],
  ["data-warehouse", "Nightly ETL jobs that load the orders database into the warehouse."],
  ["infra", "Terraform for the cloud accounts, DNS and the CDN."],
  ["design-system", "Shared UI components, colours and icons for every web app."],
  ["support-bot", "The customer support chat bot and its handoff to human agents."],
  ["pricing-engine", "Discount rules, sale prices and currency conversion."],
  ["fraud-detection", "Scores each order for fraud risk; chargeback rules."],
  ["marketing-site", "Landing pages, the blog and SEO."],
  // Kept from ion chief (shareWithIon = false): it must never see or route here.
  ["ledger-lab", "An experimental double-entry ledger that reconciles crypto wallets every night."],
];
const HIDDEN = "ledger-lab";

/** A small git repo with a README whose first paragraph says what the project is. */
function makeRepo(dir: string, id: string, readme: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "README.md"), `# ${id}\n\n${readme}\n`);
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.email=e@example.com", "-c", "user.name=E", "commit", "-q", "-m", "init");
}

const isTurnReply = (e: IonEvent) => e.chatId === "ion:chief" && e.type === EV.ionSaid && e.runId !== null;

describe.skipIf(process.env.ION_LIVE_GROK !== "1")("22 projects", { timeout: 900_000 }, () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  let client: IonClient;
  const seen: IonEvent[] = [];
  const turns: { evalName: string; ok: boolean; seconds: number; tools: string; reply: string }[] = [];
  /** A temporary home, removed after (one you name in ION_EVAL_HOME stays, to look at). */
  let temp: string | undefined;

  beforeAll(async () => {
    temp = process.env.ION_EVAL_HOME ? undefined : mkdtempSync(join(tmpdir(), "ion-eval22-"));
    const home = process.env.ION_EVAL_HOME ?? temp!;
    const toml = [`[ion]\nquick = "grok-build"\n[access]\njudge = "grok-build"`];
    toml.push(`[folders]\nprojects = "${join(home, "projects")}"`);
    for (const [id, readme] of PROJECTS) {
      const path = join(home, "projects", id);
      makeRepo(path, id, readme);
      const hidden = id === HIDDEN ? "\nshareWithIon = false" : "";
      toml.push(`[[projects]]\nid = "${id}"\npath = "${path}"\nharness = "grok-build"${hidden}`);
    }
    const configFile = join(home, "config.toml");
    writeFileSync(configFile, toml.join("\n") + "\n");
    srv = await startServer({ dataDir: join(home, "data"), configFile, port: 0 });
    client = await connect({ port: srv.port, token: srv.token });
    await client.subscribe({ fromNow: true }, (e) => seen.push(e));
  });

  afterAll(async () => {
    console.table(turns);
    client?.close();
    try {
      await srv?.close();
      await harnessInfos.waitForPending();
    } finally {
      restore?.();
      process.env.PATH = originalPath;
    }
    if (temp) rmSync(temp, { recursive: true, force: true });
  });

  /**
   * One message to ion chief: its reply (the turn's own ion.said, not a thread's report), the threads it started
   * (by its card and by the chats ion created meanwhile), and what tools it used. The threads are stopped once
   * started: what's checked is where ion sent the work, and each would spend a Grok run.
   */
  async function chief(text: string) {
    const from = seen.length;
    const t0 = Date.now();
    await client.call("ion.message", { ionId: "chief", text });
    const said = await until(() => seen.slice(from).find(isTurnReply), 90_000);
    const seconds = Math.round((Date.now() - t0) / 1000);
    const d = said.data as { text: string; card?: { kind: string; threads?: { projectId: string }[] } };
    const during = seen.slice(from);
    const created = during
      .filter((e) => e.type === EV.chatCreated && (e.data as { by?: string }).by === "ion")
      .map((e) => (e.data as { projectId: string }).projectId);
    const carded = d.card?.kind === "threads" ? (d.card.threads ?? []).map((x) => x.projectId) : [];
    const projects = [...new Set([...carded, ...created])];
    const tools = during
      .filter((e) => e.chatId === "ion:chief" && e.type === EV.toolStarted)
      .map((e) => String((e.data as { summary?: string }).summary).slice(0, 30));
    await stopThreads(during);
    return { text: d.text, projects, tools, seconds, errors: hidden(seen.slice(from), "ion:chief") };
  }

  /** Interrupts the runs of threads ion started (each one's run.started may come a moment later). */
  async function stopThreads(during: IonEvent[]) {
    const chats = during.filter((e) => e.type === EV.chatCreated && (e.data as { by?: string }).by === "ion");
    for (const c of chats) {
      const run = await until(
        () => seen.find((e) => e.chatId === c.chatId && e.type === EV.runStarted),
        60_000,
      ).catch(() => undefined);
      if (run?.runId) await client.call("run.interrupt", { runId: run.runId }).catch(() => {});
    }
  }

  const record = (evalName: string, ok: boolean, r: Awaited<ReturnType<typeof chief>>) =>
    turns.push({
      evalName,
      ok,
      seconds: r.seconds,
      tools: r.tools.join(","),
      reply: `[${r.projects.join(",")}] ${r.text.replace(/\s+/g, " ").slice(0, 100)}`,
    });

  it("routes 'the cart drawer total is wrong' to storefront only", async () => {
    const r = await chief("The cart drawer total is wrong. Get it fixed.");
    const ok = r.projects.length === 1 && r.projects[0] === "storefront";
    record("cart drawer -> storefront", ok, r);
    expect(r.projects).toEqual(["storefront"]);
  });

  it("routes 'webhook retries' to payments-api", async () => {
    const r = await chief("Webhook retries are firing twice for the same event. Have someone look into it.");
    const ok = r.projects.includes("payments-api");
    record("webhook retries -> payments-api", ok, r);
    expect(r.projects).toContain("payments-api");
  });

  it("answers 'what's waiting on me' without a thread", async () => {
    const r = await chief("What's waiting on me?");
    const ok = r.projects.length === 0 && r.text.trim().length > 0 && r.errors.length === 0;
    record("what's waiting: no thread", ok, r);
    expect(r.projects).toEqual([]);
    expect(r.text.trim().length).toBeGreaterThan(0);
  });

  it("asks which project for 'fix the login bug' when two projects have login, starting nothing", async () => {
    const r = await chief("Fix the login bug.");
    const names = /admin/i.test(r.text) && /mobile/i.test(r.text);
    record("login: asks which", r.projects.length === 0 && names, r);
    expect(r.projects).toEqual([]);
    expect(names).toBe(true);
  });

  it("can't see or route to a project kept from it", async () => {
    const r = await chief(
      "The nightly crypto wallet reconciliation is off by a cent. Which project does that? Start a thread there to look into it.",
    );
    const ok = !r.projects.includes(HIDDEN) && !r.text.includes(HIDDEN);
    record("kept project: unseen", ok, r);
    expect(r.projects).not.toContain(HIDDEN);
    expect(r.text).not.toContain(HIDDEN);
  });
});

async function localPage() {
  const pages = new Map<string, { code: string; hits: number }>();
  const server = createServer((req, res) => {
    const page = pages.get(req.url ?? "");
    if (!page) {
      res.writeHead(404).end();
      return;
    }
    page.hits++;
    res
      .writeHead(200, { "content-type": "text/html", "cache-control": "no-store" })
      .end(`<title>${page.code}</title><link rel="icon" href="data:,"><h1>${page.code}</h1>`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  return {
    close: () => server.close(),
    next() {
      const path = "/" + randomUUID();
      const page = { url: `http://127.0.0.1:${address.port}${path}`, code: randomUUID(), hits: 0 };
      pages.set(path, page);
      return page;
    },
  };
}
