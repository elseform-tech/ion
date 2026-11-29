import type { HarnessAdapter } from "@ion/adapter-kit";
import type { HarnessInfo } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { ModelLists } from "./model-lists.js";

// The user, 2026-11-29: the agents' model lists are read again in the background, never holding a screen, and one
// agent at a time (never several agents' processes at once).
const info = (id: string, more: Partial<HarnessInfo> = {}): HarnessInfo => ({
  id,
  label: id,
  installed: true,
  signedIn: true,
  models: [],
  defaultModel: null,
  ...more,
});

function setup(o: { infos: HarnessInfo[]; answers?: Record<string, boolean> }) {
  const order: string[] = [];
  const reread: string[] = [];
  let going = 0;
  let most = 0;
  const upkeeps: string[] = [];
  const adapter = (id: string) =>
    ({
      refreshModels: async (x?: { upkeep?: boolean }) => {
        going++;
        most = Math.max(most, going);
        order.push(id);
        if (x?.upkeep) upkeeps.push(id);
        await new Promise((r) => setTimeout(r, 5));
        going--;
        return o.answers?.[id] ?? true;
      },
    }) as unknown as HarnessAdapter;
  const lists = new ModelLists({
    ids: () => o.infos.map((h) => h.id),
    adapter,
    known: async (id) => o.infos.find((h) => h.id === id),
    reread: async (id) => {
      reread.push(id);
    },
  });
  return { lists, order, reread, upkeeps, most: () => most };
}

describe("ModelLists", () => {
  it("reads every ready agent's list one at a time, skipping one not installed or signed out", async () => {
    const s = setup({
      infos: [
        info("opencode"),
        info("codex", { signedIn: false }),
        info("grok-build"),
        info("x", { installed: false }),
      ],
    });
    await s.lists.refreshAll({ upkeep: true });
    expect(s.order).toEqual(["opencode", "grok-build"]);
    expect(s.upkeeps).toEqual(["opencode", "grok-build"]);
    expect(s.most()).toBe(1);
    expect(s.reread).toEqual(["opencode", "grok-build"]);
  });

  it("re-reads what ion knows only when the agent answered (a failed read keeps the list ion has)", async () => {
    const s = setup({ infos: [info("claude-code"), info("opencode")], answers: { "claude-code": false } });
    await Promise.all([s.lists.refresh("claude-code"), s.lists.refresh("opencode")]);
    expect(s.order).toEqual(["claude-code", "opencode"]);
    expect(s.most()).toBe(1);
    expect(s.reread).toEqual(["opencode"]);
  });
});
