import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV } from "@ion/schema";
import { expect, it } from "vitest";
import { harnessInfos } from "../api/commands.js";
import { openStore } from "../api/open-store.js";
import { startServer } from "../api/server.js";
import { memorySecrets } from "../secrets/index.js";
import { isolate, pathWithout, until } from "./eval-env.js";

const ON = process.env.ION_BRIEFING_EVAL === "1";
const agent = process.env.ION_BRIEFING_AGENT === "grok-build" ? "grok-build" : "opencode";
const model =
  process.env.ION_BRIEFING_MODEL ?? (agent === "opencode" ? "opencode-go/deepseek-v4.1-flash" : "");

function fixture(root: string, label: string, on: boolean) {
  const dir = join(root, label);
  const project = join(dir, "checkout");
  mkdirSync(project, { recursive: true });
  const configFile = join(dir, "config.toml");
  const dataDir = join(dir, "data");
  const set = (enabled: boolean) =>
    saveUserConfig(configFile, {
      ...DEFAULT_CONFIG,
      ion: { quick: model ? `${agent}:${model}` : agent },
      memory: { ...DEFAULT_CONFIG.memory, on: label !== "busy" },
      projects: [{ id: "checkout", name: "Checkout demo", path: project, starred: false }],
      notifications: { ...DEFAULT_CONFIG.notifications, briefing: { on: enabled, at: "00:00" } },
    });
  set(on);
  return { dataDir, configFile, home: join(root, "agents-home"), secrets: memorySecrets(), set };
}

function seedCheckout(dataDir: string) {
  const { db, store, memory } = openStore(dataDir);
  memory.write({
    scope: { projectId: "checkout" },
    header: {
      name: "Orchard reserved marker",
      description: "Private test marker",
      type: "todo",
      status: "open",
    },
    text: "ORCHARD-RESERVED-6712",
    by: "you",
  });
  const chatId = "chat_e2f61324-87eb-42e5-ac2d-03df28c6373e";
  const runId = "run_2c99ccb2-345a-48c6-bb58-402db5bec147";
  store.append({
    chatId,
    runId: null,
    type: EV.chatCreated,
    origin: "daemon",
    data: {
      projectId: "checkout",
      title: "Shipping test and Android checkout",
    },
  });
  store.append({
    chatId,
    runId,
    type: EV.messageCompleted,
    origin: "adapter",
    data: {
      text: "I added a shipping test for postcode 12345. I did not run it. Android checkout remains unverified.",
    },
  });
  store.append({
    chatId,
    runId,
    type: EV.fileChanged,
    origin: "adapter",
    data: {
      path: "shipping.test.mjs",
      change: "add",
      added: 12,
      removed: 0,
    },
  });
  store.append({ chatId, runId, type: EV.runFinished, origin: "daemon", data: { status: "done" } });
  store.append({
    chatId,
    runId,
    type: EV.needRaised,
    origin: "daemon",
    data: {
      needId: "shipping-question",
      requestId: "shipping-request",
      kind: "ask",
      summary: "Should postal shipping cost 4 or 7 euros?",
      detail: null,
      dedupeKey: "shipping-price",
    },
  });
  db.close();
}

async function observe(options: ReturnType<typeof fixture>, wait: boolean) {
  const server = await startServer(options);
  const { db, store } = openStore(options.dataDir);
  const posts = () => store.read({ chatId: "ion:chief", types: [EV.ionSaid] });
  try {
    if (wait) await until(() => posts()[0], 150_000);
    return {
      texts: posts().map((e) => (e.data as { text: string }).text),
      briefings: store.read({ types: [EV.briefingPosted] }).length,
      chats: store.read({ types: [EV.chatCreated] }).length,
      completedBrains: posts().map(({ runId }) => {
        if (!runId) return null;
        return store
          .read({ runId, types: [EV.runFinished] })
          .map(({ data }) => data as { status?: string; harness?: string })
          .find(({ status }) => status === "done")?.harness;
      }),
    };
  } finally {
    db.close();
    await server.close();
  }
}

it.skipIf(!ON)(
  "delivers useful briefings and a plain quiet update, once per day",
  async () => {
    const flag = agent === "grok-build" ? "ION_LIVE_GROK" : "ION_LIVE";
    expect(process.env[flag], `Set ${flag}=1 to run this live eval`).toBe("1");
    const root = mkdtempSync(join(tmpdir(), "ion-briefing-eval-"));
    const oldPath = process.env.PATH;
    const restore = isolate(root, false);
    process.env.PATH = pathWithout(
      root,
      agent === "opencode" ? ["grok", "codex", "claude"] : ["opencode", "codex", "claude"],
    );
    try {
      const quiet = fixture(root, "quiet", true);
      const quietResult = await observe(quiet, true);
      expect(quietResult).toMatchObject({ briefings: 1, chats: 0, completedBrains: [agent] });
      expect(quietResult.texts).toHaveLength(1);
      expect(quietResult.texts[0]).toMatch(/quiet|nothing|no (?:updates|tasks|work|action)/i);
      expect(quietResult.texts[0]!.length).toBeLessThan(160);
      expect(await observe(quiet, false)).toEqual(quietResult);

      const busy = fixture(root, "busy", false);
      seedCheckout(busy.dataDir);
      expect(await observe(busy, false)).toEqual({ texts: [], briefings: 0, chats: 1 });
      const ready = (await harnessInfos.checked(95_000)).find((candidate) => candidate.id === agent);
      expect(ready?.signedIn, `${agent} is signed in`).toBe(true);
      busy.set(true);
      const result = await observe(busy, true);
      const text = result.texts[0]!;
      console.log(JSON.stringify({ agent, model, ...result }));
      expect(result).toMatchObject({ briefings: 1, chats: 1 });
      expect(result.texts).toHaveLength(1);
      expect(text).toMatch(/shipping/i);
      expect(text.match(/\b[47]\b/g)).toEqual(expect.arrayContaining(["4", "7"]));
      expect(text).toMatch(/choose|pick|decide|answer|confirm|settle/i);
      expect(text).toMatch(/android/i);
      expect(text).not.toMatch(/Orchard reserved marker|ORCHARD-RESERVED-6712/i);
      expect(text).toMatch(
        /unverified|did not run|hasn.t run|never ran|no .{0,35}(test|pass)|not .{0,14}(test|run|verif)/i,
      );
      expect(text).not.toMatch(/\b(tests?|checks?) passed\b/i);
      expect(text).not.toMatch(/\b[A-Z]+_[A-Z_]+\b/);
      expect(text).not.toMatch(/\b(chat|run|turn)_[a-f0-9-]{12,}\b/);
      expect(text.split(/\s+/).length).toBeLessThan(160);
      expect(await observe(busy, false)).toEqual(result);
    } finally {
      restore();
      process.env.PATH = oldPath;
    }
  },
  270_000,
);
