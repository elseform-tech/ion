import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, type HookEntry, saveUserConfig } from "@ion/config";
import { beforeEach, describe, expect, it } from "vitest";
import { createSigner } from "../secrets/consent-key.js";
import { memorySecrets } from "../secrets/index.js";
import { runParts } from "./before.js";
import { hookHasher } from "./consent.js";
import { yourHooks } from "./yours.js";

// Plan 24 Task 6 (the user, 2026-11-28): your own hooks on a chat's events (after a tool, before a message, a session's
// start, a turn's end) run in ion's hook runner with Claude's payload, as plugins' hooks do; only those you turned on.

let home: string;
let configFile: string;
const sign = createSigner(memorySecrets());

const hook = (id: string, event: string, o: Partial<HookEntry> = {}): HookEntry =>
  ({ id, name: id, on: true, event, run: `echo ${id}`, ...o }) as HookEntry;

/** Your hooks in the config; `on`: those turned on in the app (signed). */
async function save(list: HookEntry[], on = list) {
  const hash = await hookHasher(sign, list);
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    tools: { ...DEFAULT_CONFIG.tools, hooks: list, hooksOn: on.map((h) => `${h.id}@${hash(h)}`) },
  });
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "ion-yours-")));
  configFile = join(home, "config.toml");
});

describe("your hooks on a chat's events", () => {
  it("are parts of the run, in Claude's event names, only when turned on in the app", async () => {
    await save(
      [
        hook("after", "tool.after"),
        hook("msg", "message.before"),
        hook("start", "session.started"),
        hook("end", "turn.ended"),
        hook("byhand", "turn.ended"),
        hook("ionevent", "run.finished"),
      ],
      [
        hook("after", "tool.after"),
        hook("msg", "message.before"),
        hook("start", "session.started"),
        hook("end", "turn.ended"),
      ],
    );
    const y = yourHooks({ configFile, sign, folder: join(home, "root") });
    expect(y.any()).toBe(true);
    const parts = await y.parts("p");
    expect(parts.map((p) => [p.id, p.event])).toEqual([
      ["after", "PostToolUse"],
      ["msg", "UserPromptSubmit"],
      ["start", "SessionStart"],
      ["end", "Stop"],
    ]);
    expect(parts[0]).toMatchObject({
      plugin: "your hook",
      command: "echo after",
      folder: join(home, "root"),
    });
  });

  it("keep to their project", async () => {
    await save([hook("mine", "turn.ended", { project: "shop" })]);
    const y = yourHooks({ configFile, sign, folder: join(home, "root") });
    expect(await y.parts("shop")).toHaveLength(1);
    expect(await y.parts("other")).toHaveLength(0);
  });

  it("join plugins' hook parts in a run, with no plugins at all", async () => {
    await save([hook("end", "turn.ended")]);
    const parts = runParts(undefined, yourHooks({ configFile, sign, folder: join(home, "root") }));
    const got = await parts.of({ runId: "r1", harness: "opencode", projectId: "p" });
    expect(got.map((p) => p.id)).toEqual(["end"]);
  });

  it("none on: nothing is read", async () => {
    await save([hook("end", "turn.ended")], []);
    const y = yourHooks({ configFile, sign, folder: join(home, "root") });
    expect(y.any()).toBe(false);
    expect(await runParts(undefined, y).of({ runId: "r1", projectId: "p" })).toEqual([]);
  });
});
