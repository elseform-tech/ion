import type { NeedInfo, NewEvent } from "@ion/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { pickFor, waitingFor, waitingWhy } from "./answer.js";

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
      { label: "Allow", consequence: "" },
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

describe("an answer through an ion", () => {
  const n = {
    choices: [{ label: "Allow" }, { label: "Deny" }, { label: "Always allow in this project" }],
  } as NeedInfo;

  it("is the choice your message names", () => {
    expect(pickFor(n, { choice: "Allow", request: "Yes, allow the npm publish." })).toEqual({ pick: 1 });
  });

  it("never a choice you didn't say: not Deny, not Always", () => {
    expect(pickFor(n, { choice: "Deny", request: "Yes, allow it." })).toHaveProperty("why");
    expect(pickFor(n, { choice: "Always allow in this project", request: "allow it" })).toHaveProperty("why");
    expect(pickFor(n, { choice: "Maybe", request: "maybe" })).toHaveProperty("why");
  });

  it("with no choice, your own words are the answer", () => {
    expect(pickFor(n, { request: "Only after the tests pass." })).toEqual({
      pick: "Only after the tests pass.",
    });
  });
});
