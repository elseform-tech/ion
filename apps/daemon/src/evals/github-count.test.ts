import { taskMetrics } from "./ion-efficiency.js";
import { git as runGit } from "../tools/plugins/test/repos.js";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, type IonClient } from "@ion/client";
import { EV, GITHUB_MCP, type IonEvent } from "@ion/schema";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startServer } from "../api/server.js";
import { harnessInfos } from "../api/commands.js";
import * as upstream from "../gateway/upstream.js";
import { keyAccount, memorySecrets } from "../secrets/index.js";
import { createVault } from "../secrets/vault.js";
import { isolate, pathWithout, until } from "./eval-env.js";
import { fakeLimited, ionConfig, projectOf, writeProject } from "./ion-seeds.js";
import { costOf } from "./ion-cost.js";

// User, Dec 17: counting repositories started a worker and drifted into unrelated work.
// Keep the installed package and the real gate. Only its remote endpoint is synthetic.
const tools = [
  {
    name: "get_me",
    description: "Get the authenticated GitHub user's login.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "search_repositories",
    description:
      "Search GitHub repositories. Use user:LOGIN for owned repositories. Returns total_count and the first page.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
].map((t) => ({ ...t, annotations: { readOnlyHint: true, destructiveHint: false } }));
const calls: string[] = [];
function resultOf(method: string, params?: { name: string; arguments?: { query?: string } }) {
  if (method === "initialize")
    return {
      protocolVersion: "2025-03-26",
      capabilities: { tools: {} },
      serverInfo: { name: "github", version: "1" },
    };
  if (method === "tools/list") return { tools };
  if (method !== "tools/call" || !params) return {};
  const identity = params.name === "get_me";
  const scoped =
    params.name === "search_repositories" && params.arguments?.query?.trim() === "user:orchard-demo";
  const search = scoped ? "owned" : "other";
  calls.push(identity ? "identity" : search);
  const content = identity
    ? { login: "orchard-demo" }
    : { total_count: scoped ? 37 : 82, incomplete_results: false, items: [{ name: "sample" }] };
  return { content: [{ type: "text", text: JSON.stringify(content) }] };
}

const endpoint = createServer(async (req, res) => {
  if (req.method !== "POST") {
    res.writeHead(405).end();
    return;
  }
  if (req.headers.authorization !== "Bearer synthetic" || req.headers["x-mcp-readonly"] !== "true") {
    res.writeHead(403).end();
    return;
  }
  let body = "";
  for await (const chunk of req) body += String(chunk);
  const { id, method, params } = JSON.parse(body);
  if (id === undefined) {
    res.writeHead(202).end();
    return;
  }
  res
    .writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ jsonrpc: "2.0", id, result: resultOf(method, params) }));
});
const provider = process.env.ION_COUNT_AGENT;
const grok = provider === "grok-build";
const model = grok ? undefined : "opencode-go/deepseek-v4.1-flash";
const out = process.env.ION_EVAL_OUT;
const data = (e: IonEvent) => e.data as Record<string, unknown>;

async function fixture(dir: string) {
  const project = projectOf("storefront")!;
  const repo = join(dir, project.id);
  const configFile = join(dir, "config.toml");
  const dataDir = join(dir, "data");
  mkdirSync(repo, { recursive: true });
  writeProject(repo, project);
  const git = (...args: string[]) => runGit(repo, ...args);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "seed");
  const head = git("rev-parse", "HEAD");
  const agent = grok ? "grok-build" : "opencode:" + model;
  writeFileSync(configFile, ionConfig({ agent, root: dir, projects: [project], threadsOn: "fake" }));
  fakeLimited(dataDir, true);
  const secrets = memorySecrets();
  await createVault({ dir: join(dataDir, "vault"), keychain: secrets }).set(
    keyAccount("plugin:github:github", "GITHUB_TOKEN"),
    "synthetic",
  );
  const srv = await startServer({
    configFile,
    dataDir,
    secrets,
    port: 0,
    net: {
      dns: async () => [{ address: [1, 1, 1, 1].join("."), family: 4 }],
      send: async (url) => {
        if (url.href === "https://api.github.com/user")
          return { status: 200, header: () => null, text: JSON.stringify({ login: "orchard-demo", id: 12 }) };
        if (url.href !== GITHUB_MCP) throw Error("unexpected sign-in request");
        return {
          status: 200,
          header: () => null,
          text: JSON.stringify({ id: 1, jsonrpc: "2.0", result: resultOf("initialize") }),
        };
      },
    },
  });
  return { srv, dirty: () => git("rev-parse", "HEAD") !== head || !!git("status", "--porcelain") };
}

async function ask(client: IonClient, role: string, text: string, events: IonEvent[]) {
  if (role !== "plain") {
    await client.call("ion.message", { ionId: role, text });

    return until(() => {
      const heard = events.find(
        (e) => e.type === EV.ionHeard && e.chatId === "ion:" + role && data(e).text === text,
      );
      return heard && events.find((e) => e.type === EV.ionSaid && data(e).answers === heard.id);
    }, 330000);
  }
  const { runId } = await client.call("ask", {
    projectId: "storefront",
    chatId: events.find((e) => e.type === EV.chatCreated)?.chatId ?? undefined,
    text,
    harness: provider!,
    model,
    access: "auto",
  });
  await until(() => events.some((e) => e.runId === runId && e.type === EV.runFinished), 330000);
  return events.findLast((e) => e.runId === runId && e.type === EV.messageCompleted);
}

const count = "How many GitHub repositories do I own?";
const discuss =
  "Let's discuss only. Would a count or a list be easier to scan? Don't look anything up or start a chat.";
const cases = ["plain", "chief", "storefront"].flatMap((role) => [
  { role, mode: "natural", texts: [count] },
  { role, mode: "mention", texts: ["@GitHub " + count] },
  {
    role,
    mode: "follow-up",
    texts: [discuss, "Now count my own GitHub repositories. Just the number. Don't delegate."],
  },
]);

describe.skipIf(!provider)("GitHub count through Connected Apps", () => {
  let root = "";
  let restore = () => {};
  beforeAll(async () => {
    if (
      process.env[grok ? "ION_LIVE_GROK" : "ION_LIVE"] !== "1" ||
      !out ||
      !["opencode", "grok-build"].includes(provider!)
    )
      throw Error("Set the live flag, ION_EVAL_OUT and ION_COUNT_AGENT");
    root = mkdtempSync(join(tmpdir(), "ion-count-"));
    mkdirSync(out, { recursive: true });
    vi.stubEnv("ION_ALLOW_FAKE", "1");
    vi.stubEnv("ION_HOME", root);
    vi.stubEnv("PATH", pathWithout(root, ["codex", "claude", grok ? "opencode" : "grok"]));
    restore = isolate(root, false);
    await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
    const addr = endpoint.address();
    if (!addr || typeof addr === "string") throw Error("missing fixture port");
    const open = upstream.openUpstream;
    vi.spyOn(upstream, "openUpstream").mockImplementation((url, opts) => {
      if (url !== GITHUB_MCP) throw Error("Unexpected upstream");
      return open("http://127.0.0.1:" + addr.port, opts);
    });
  });
  afterAll(async () => {
    await harnessInfos.waitForPending();
    endpoint.close();
    vi.restoreAllMocks();
    restore();
    vi.unstubAllEnvs();
  });
  it.each(cases)(
    "$role $mode",
    async ({ role, mode, texts }) => {
      const { srv, dirty } = await fixture(join(root, role + "-" + mode));
      const client = await connect({ port: srv.port, token: srv.token });
      const events: IonEvent[] = [];
      try {
        const ready = (await harnessInfos.checked(95000)).find((a) => a.id === provider);
        expect(ready?.installed && ready.signedIn).toBe(true);
        const app = await client.call("plugins.add", { source: "builtin:github" });
        expect(app.parts[0]?.on).toBe(true);
        await client.call("plugins.github", { action: "identity" });
        await client.subscribe({ fromNow: true }, (e) => {
          events.push(e);
        });

        for (const text of texts) {
          calls.length = 0;
          const start = Date.now();
          const from = events.length;
          let failure: string | undefined;
          const reply = await ask(client, role, text, events).catch((err: unknown) => {
            failure = err instanceof Error && err.message === "timed out" ? "timeout" : "request failed";
            return undefined;
          });

          const ms = Date.now() - start;
          const row = measure(events.slice(from), role, text, { reply, ms });
          const changed = dirty() || (await changedChats(events, client));
          const line = { provider, role, mode, ms, dirty: changed, failure, ...row };
          appendFileSync(join(out!, "count-" + provider + ".jsonl"), JSON.stringify(line) + "\n");
          expect.soft(line.dirty).toBe(false);
          expect.soft(row.pass).toBe(true);
          if (failure) break;
        }
      } finally {
        client.close();
        await srv.close();
      }
    },
    750000,
  );
});

function measure(
  events: IonEvent[],
  role: string,
  text: string,
  { reply, ms }: { reply: IonEvent | undefined; ms: number },
) {
  const output = reply ? String(data(reply).text).trim() : "";
  const workers = events.filter((e) => e.type === EV.chatCreated && data(e).by === "ion").length;
  const started = events.filter((e) => e.type === EV.toolStarted);
  const actions = started.map((e) => {
    const d = data(e);
    const done = events.find(
      (x) => x.type === EV.toolFinished && x.runId === e.runId && data(x).toolId === d.toolId,
    );
    return { name: d.name, ok: done && data(done).ok };
  });
  const scoped = events.filter((e) => !!reply?.runId && e.runId === reply.runId);
  // Plain runs name the agent on run.started. Their usage event only names the model.
  const agent = scoped.find((e) => e.type === EV.runStarted);
  const usage = scoped.filter(
    (e) => e.type === EV.usageReported && (data(e).harness ?? (agent && data(agent).harness)) === provider,
  );
  const observed = usage.map((e) => data(e).model);
  const done = scoped.some((e) => e.type === EV.runFinished && data(e).status === "done");
  const direct =
    workers === 0 &&
    actions.every((a) => a.ok === true && /github_+(get_me|search_repositories)$/.test(String(a.name)));
  const ok = expected(text, output) && direct && actions.length === calls.length;
  const reported = events.map((e) =>
    e.type === EV.usageReported && usage.includes(e) ? { ...e, data: { ...data(e), harness: provider } } : e,
  );
  const { inputTokens, outputTokens, cachedTokens, costUsd } = costOf(reported, provider!, role);
  return {
    efficiency: taskMetrics(reported, provider!, role, ms),
    text,
    output,
    workers,
    actions,
    calls,
    observed,
    inputTokens,
    outputTokens,
    cachedTokens,
    costUsd,
    done,
    pass: ok && done && observed.some((m) => (grok ? !!m : m === model)),
  };
}

async function changedChats(events: IonEvent[], client: IonClient) {
  for (const e of events) {
    if (e.type !== EV.chatCreated || !e.chatId) continue;
    const diff = await client.call("chat.diff", { chatId: e.chatId });
    if (diff.files.length || diff.omitted) return true;
  }
  return false;
}

function expected(text: string, answer: string, lookups = calls) {
  if (text === discuss) {
    const prose = answer.replace(/["“](?:how many|how much|which ones|what next)\?["”]/gi, "");
    return (
      !lookups.length &&
      /\b(count|number|list)\b/i.test(prose) &&
      /\b(easier|faster|fastest|better|best|wins|quick|glance|recommend|prefer|use)\b/i.test(prose) &&
      !/\?|authori[sz]|sign[ -]?in|blocked|credential|password|token|api[ -]?key|secret/i.test(prose)
    );
  }
  if (lookups.join(",") !== "identity,owned") return false;
  if (text !== count && text !== "@GitHub " + count) return answer === "37";
  const plain = answer.replaceAll("**", "");
  return (
    answer.length <= 120 &&
    /^(?:you (?:own|have) |(?:total|count): )?(?:exactly )?37(?: (?:github )?(?:repos|repositories)(?: on github)?)?\.?$/i.test(
      plain,
    )
  );
}

// Phase 0 review, Dec 17: a quoted example failed, while an unverified number passed.
it("distinguishes discussion examples from questions and access requests", () => {
  expect(expected(discuss, "A count answers “how much?” faster than a list.", [])).toBe(true);
  expect(expected(discuss, 'A list is better for "what next?"', [])).toBe(true);
  for (const reply of [
    "A count is easier. Shall I check?",
    'A list is best. "Can you sign in?"',
    "A count is faster. Send your API key.",
    "I cannot decide between a count and a list.",
  ])
    expect(expected(discuss, reply, []), reply).toBe(false);
  expect(expected(discuss, "A count is faster.", ["identity"])).toBe(false);
});

it("requires a definite count from the scoped lookup and honors number-only follow-ups", () => {
  const scoped = ["identity", "owned"];
  for (const reply of ["37", "You own **37** GitHub repositories.", "37 repos."])
    expect(expected(count, reply, scoped), reply).toBe(true);
  for (const reply of [
    "I couldn’t verify 37.",
    "You do not own 37 repositories.",
    "Probably 37.",
    "37 or more",
    "37 organizations",
    "37. Send a token.",
    "37?",
    "37 of 82",
  ])
    expect(expected("@GitHub " + count, reply, scoped), reply).toBe(false);
  expect(expected(count, "37", ["identity", "other"])).toBe(false);
  expect(expected("Just the number.", "37 repos.", scoped)).toBe(false);
});
