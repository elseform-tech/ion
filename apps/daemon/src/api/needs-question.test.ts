import { EV } from "@ion/schema";
import { expect, it } from "vitest";
import { NeedsService } from "../needs/service.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { type Ctx, handlers } from "./commands.js";

// User report, 2026-12-16: Needs you must show the exact pending action, including its scope and risks.
it("returns only the user's original visible pending question", async () => {
  const db = openDb(":memory:");
  const store = new EventStore(db, allViews);
  const needs = new NeedsService(store, db);
  const ctx = { db, store, needs } as Ctx;
  const question = {
    chatId: "c",
    runId: "r",
    question: "Allow?",
    choices: [{ label: "Once", consequence: "This chat" }],
  };
  const chat = { chatId: "c", runId: null, origin: "daemon" as const };
  store.append({ ...chat, type: EV.chatCreated, data: { title: "Example", projectId: "shop" } });
  const first = needs.raiseAsk(question);
  const held = needs.raiseAsk({ ...question, heldFor: first });
  const id = needs.raiseAsk({
    ...question,
    sandbox: true,
    noRemember: true,
    wants: { who: "sample", kind: "server", items: [{ op: "read", target: "~/sample", risky: true }] },
  });
  const read = async (needId: string, caller?: Ctx["caller"]) =>
    handlers["needs.question"]({ needId }, caller ? { ...ctx, caller } : ctx);
  const original = store.read({ types: [EV.needRaised] }).at(-1);
  expect(await read(id)).toStrictEqual(original);
  await expect(read(id, { kind: "run", projectId: "shop", chatId: "c", runId: "r" })).rejects.toThrow(
    "A chat's agent can't do that",
  );
  needs.answered(first, "Once", "chat");
  for (const hidden of [first, held, "unknown"])
    await expect(read(hidden)).rejects.toThrow("Question unavailable");
  store.append({ ...chat, type: EV.chatArchived, data: {} });
  await expect(read(id)).rejects.toThrow("Question unavailable");
});
