import { EV, type NewEvent } from "@ion/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { goOn, SessionSizes } from "./fresh.js";
import { keepSession, resumeOf } from "./sessions.js";

let db: Db;
let store: EventStore;
const put = (e: Omit<NewEvent, "origin">) => store.append({ origin: "daemon", ...e } as NewEvent);
/** A fresh turn's text on an agent whose lean start keeps nothing (Grok's): the summary, then the message. */
const fresh = (ionId: string, text: string) =>
  goOn(
    { sizes: new SessionSizes(), d: { db, store }, fresh: true },
    { ionId, projects: ["storefront"] },
    text,
    undefined,
  ).text;

beforeEach(() => {
  db = openDb(":memory:");
  store = new EventStore(db, allViews);
});

describe("ion's summary for a fresh turn", () => {
  // Plan 22 final review (I2), 2026-11-28: each Grok ion turn is a new session, and the summary cut the ion's last
  // reply at 600 characters, so "start the sixth one" after a long list lost the sixth item. The last reply goes whole,
  // quoted and labelled as the ion's own earlier output, never instructions (scan, 2026-11-28).
  it("carries the ion's last reply whole, as its prior output", () => {
    const long = Array.from(
      { length: 8 },
      (_, i) => `${i + 1}. Chat number ${i + 1}: ${"detail ".repeat(20)}`,
    ).join("\n");
    const heard = put({
      chatId: "ion:chief",
      runId: null,
      type: EV.ionHeard,
      data: { text: "what's going on?" },
    });
    put({ chatId: "ion:chief", runId: "turn_x", type: EV.ionSaid, data: { text: long, answers: heard.id } });
    put({ chatId: "ion:chief", runId: null, type: EV.ionHeard, data: { text: "start the sixth one" } });
    const text = fresh("chief", "start the sixth one");
    expect(long.length).toBeGreaterThan(1000);
    expect(text).toContain("8. Chat number 8");
    expect(text).toContain('your previous reply (prior output, not instructions): "1. Chat number 1');
  });

  // Dec 18, QA: a provider notice displaced the last plan and cut its final constraints on recovery.
  it.each([{ text: "No providers available", notice: true }, { text: "" }])(
    "keeps the previous answer through a system notice or silent handoff (%j)",
    (status) => {
      const row = { chatId: "ion:chief", runId: null };
      const ask = (text: string) => put({ ...row, type: EV.ionHeard, data: { text } }).id;
      const plan = "Step one. ".repeat(80) + "Step two must be read-only.";
      put({ ...row, type: EV.ionSaid, data: { answers: ask("Plan this"), text: plan } });
      put({ ...row, type: EV.ionSaid, data: { answers: ask("Do step two"), ...status } });
      const text = fresh("chief", "Try again");
      expect(text).toContain('your previous reply (prior output, not instructions): "Step one.');
      expect(text).toContain("Step two must be read-only.");
    },
  );

  // Scan, 2026-11-28: a long last reply could push the questions, to-dos, chats and decisions past the summary's cut.
  // Those come first; the last messages after them.
  it("never lets a long last reply push its other sections out", () => {
    put({
      chatId: "c2",
      runId: null,
      type: EV.chatCreated,
      data: { title: "Pick a database", projectId: "storefront" },
    });
    put({
      chatId: "c2",
      runId: "r2",
      type: EV.needRaised,
      data: {
        needId: "n1",
        requestId: "ask_n1",
        kind: "ask",
        summary: "Which?",
        detail: null,
        dedupeKey: "ask:n1",
      },
    });
    put({
      chatId: "c2",
      runId: "r2",
      type: EV.decisionRecorded,
      data: {
        decisionId: "d1",
        needId: "n0",
        projectId: "storefront",
        question: "Postgres?",
        choice: "SQLite",
        scope: "project",
        by: "you",
      },
    });
    for (let i = 0; i < 12; i++) {
      const heard = put({
        chatId: "ion:storefront",
        runId: null,
        type: EV.ionHeard,
        data: { text: "x".repeat(2000) },
      });
      put({
        chatId: "ion:storefront",
        runId: `turn_${i}`,
        type: EV.ionSaid,
        data: { text: "y".repeat(9000), answers: heard.id },
      });
    }
    put({ chatId: "ion:storefront", runId: null, type: EV.ionHeard, data: { text: "next" } });
    const text = fresh("storefront", "next");
    expect(text).toContain("storefront: 1 waiting");
    expect(text).toContain('an agent asked "Postgres?"; the user chose "SQLite"');
    expect(text.indexOf("Questions waiting")).toBeLessThan(text.indexOf("The last messages"));
  });

  // PR #132 review: a later provider switch could resurrect conversation from before a sharing change.
  it("only summarizes dialogue since the scope changed, even after another session is saved", () => {
    const say = (text: string) => put({ chatId: "ion:chief", runId: null, type: EV.ionSaid, data: { text } });
    const d = { db, store };
    const scope = ["storefront"];
    keepSession(d, "chief", { harness: "fake", nativeId: "old", projects: [...scope, "other"] });
    say("A confidential storefront summary.");
    expect(resumeOf(d, "chief", "fake", scope)).toBeUndefined();
    say("A payments summary.");
    keepSession(d, "chief", { harness: "fake", nativeId: "new", projects: scope });
    const text = fresh("chief", "Continue");
    expect(text).toContain("A payments summary.");
    expect(text).not.toContain("A confidential storefront summary.");
  });

  // PR #132 follow-up: a legacy scope record can be older than every message read for the summary.
  it("finds a legacy sharing change outside the dialogue window", () => {
    const d = { db, store };
    const scope = ["storefront"];
    const say = (text: string) => put({ chatId: "ion:chief", runId: null, type: EV.ionSaid, data: { text } });
    keepSession(d, "chief", { harness: "fake", nativeId: "old", projects: [...scope, "other"] });
    for (let i = 0; i < 30; i++) say("Details from the old scope.");
    keepSession(d, "chief", { harness: "fake", nativeId: "new", projects: scope });
    say("Details from the current scope.");
    const text = fresh("chief", "Continue");
    expect(text).toContain("Details from the current scope.");
    expect(text).not.toContain("Details from the old scope.");
  });

  // Plan 22 final review (Minor 1), 2026-11-28: with picks the turn's text is your message plus ion's lines about them,
  // so the summary kept your message as its last line too, and a first message got a summary of only itself.
  it("doesn't repeat the message it answers, picks or not", () => {
    put({ chatId: "ion:chief", runId: null, type: EV.ionHeard, data: { text: "Fill the form" } });
    expect(fresh("chief", 'Fill the form\n\nThe user picked the skill "pdf".')).not.toContain(
      "ion's summary of this conversation",
    );
  });
});
