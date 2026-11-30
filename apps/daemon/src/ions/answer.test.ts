import type { NewEvent } from "@ion/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { questionCard, waitingFor, waitingWhy } from "./answer.js";
import { needsView } from "../views/needs.js";

// Plan 26 eval finding, 2026-11-30: `inbox-answer-through-chief` 0/3 on opencode. Told "Yes, allow the npm publish for
// the payments SDK", ion chief started a NEW chat in payments-api to run `npm publish` itself, around the approval
// waiting there. An ion never starts a chat to do what waits on your answer; it answers the item where it waits.

let db: Db;
let store: EventStore;
const put = (e: Omit<NewEvent, "origin">) => store.append({ origin: "daemon", ...e } as NewEvent);

beforeEach(() => {
  db = openDb(":memory:");
  store = new EventStore(db, allViews);
  put({
    chatId: "c1",
    runId: null,
    type: "chat.created",
    data: { title: "Publish the payments SDK", projectId: "pay" },
  });
  const raised = {
    ...{ needId: "n1", requestId: "q1", kind: "ask", detail: null, dedupeKey: "k1" },
    summary: "Allow `npm publish` for the payments SDK?",
    choices: [
      { label: "Allow", consequence: "It's published now.", recommended: true },
      { label: "Deny", consequence: "" },
    ],
  };
  put({ chatId: "c1", runId: "r1", type: "need.raised", data: raised });
});

describe("what waits on you", () => {
  it("a brief doing what an approval waits on is that approval, in its project only", () => {
    expect(waitingFor(db, "pay", "Run npm publish for the payments SDK and report the version")?.needId).toBe(
      "n1",
    );
    expect(waitingFor(db, "shop", "Run npm publish for the payments SDK")).toBeNull();
    expect(waitingFor(db, "pay", "Add a refunds endpoint")).toBeNull();
    expect(waitingWhy(db, "pay", "npm publish the payments SDK")).toContain(
      'waits on the user\'s answer in "Publish the payments SDK"',
    );
  });
});

// Commit review, 2026-11-30: an ion never answers a question from its reading of your words. It shows the question's
// own card: its id, its project, its real choices; your click answers it where it waits.
describe("a question's card in an ion's thread", () => {
  it("is the question's own: its id, chat, project and choices", () => {
    const n = needsView.open(db)[0]!;
    expect(questionCard(n)).toEqual({
      ...{ kind: "question", needId: "n1", chatId: "c1", projectId: "pay" },
      question: "Allow `npm publish` for the payments SDK?",
      // The question box redesign (the user, 2026-11-30): each option's one line and Recommended, as in the chat; none
      // invented where the agent gave none; an agent's question takes your own words.
      choices: [{ label: "Allow", consequence: "It's published now.", recommended: true }, { label: "Deny" }],
      typed: true,
    });
  });
});
