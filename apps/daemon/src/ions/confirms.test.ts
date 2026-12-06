import { describe, expect, it, vi } from "vitest";
import type { Ctx } from "../api/commands.js";
import { handlers } from "../api/commands.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { Confirms } from "./confirms.js";

// Security scan of PR #36, 2026-11-24: a confirm is yours only. Its id can't be guessed (16 random bytes), and a chat's
// agent (a run's key) is refused by suggestion.answer itself, whatever the id.
describe("a one-click confirm", () => {
  it("has an id that can't be guessed", () => {
    const store = new EventStore(openDb(":memory:"), allViews);
    const c = new Confirms({ store, say: () => {} });
    const id = c.ask("shop", { question: "Save?", yes: "Save", act: async () => "Saved." });
    expect(id).toMatch(/^k[0-9a-f]{32}$/);
  });

  // December 6 live status eval: the question line did not say who needed to answer.
  it("says who's needed when it brings a worker question into the chat", () => {
    const store = new EventStore(openDb(":memory:"), allViews);
    const say = vi.fn();
    const c = new Confirms({ store, say });
    const card = {
      kind: "question" as const,
      needId: "n1",
      chatId: "c1",
      projectId: "shop",
      question: "Should I merge the cart drawer?",
      choices: [],
      typed: true,
    };
    c.show("shop", card, "turn1");
    expect(say).toHaveBeenCalledWith(
      "shop",
      "Waiting on you in shop — Should I merge the cart drawer?",
      card,
      "turn1",
    );
  });

  // PR #119 review: after a rejected Create, the replayed card claimed the project was created.
  it("records a failed action instead of a successful confirmation", async () => {
    const store = new EventStore(openDb(":memory:"), allViews);
    const c = new Confirms({ store, say: vi.fn() });
    const suggestionId = c.ask("chief", {
      question: "Create a project?",
      yes: "Create",
      act: async () => {
        throw new Error("That project already exists");
      },
    });
    await expect(c.answer(suggestionId, true)).rejects.toThrow("That project already exists");
    expect(store.read({ chatId: "ion:chief" }).at(-1)?.data).toEqual({
      suggestionId,
      keep: false,
      failed: true,
    });
  });

  it("refuses a chat's agent", async () => {
    const answer = vi.fn();
    const run = {
      caller: { kind: "run", projectId: "p", chatId: "c", runId: "r" },
      ions: { confirms: { owns: () => true, answer } },
    } as unknown as Ctx;
    await expect(
      Promise.resolve().then(() => handlers["suggestion.answer"]({ suggestionId: "k1", keep: true }, run)),
    ).rejects.toThrow("A chat's agent can't do that");
    expect(answer).not.toHaveBeenCalled();
  });
});
