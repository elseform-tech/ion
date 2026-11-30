import { EV, type IonEvent } from "@ion/schema";
import { expect, it } from "vitest";
import { movedRequest } from "./moved-request.js";

let n = 0;
const ev = (type: string, data: Record<string, unknown>): IonEvent =>
  ({ seq: ++n, ts: "", chatId: "c", runId: null, origin: "daemon", type, data }) as unknown as IonEvent;
const sent = (text: string, more: Record<string, unknown> = {}) => ev(EV.messageSent, { text, ...more });
const moved = (request?: string) =>
  ev(EV.chatHandoff, { kind: "recovered", text: "Continued", ...(request ? { request } : {}) });

// Plan 26 Grok follow-up, 2026-11-30: a moved chat's judge had no request. What it weighs instead, in order.
it("weighs the run's request, else a move's since your last message, else your last message (yours only)", () => {
  expect(movedRequest([sent("Add a dark mode")], { had: "Fix the login bug", byIon: false })).toBe(
    "Fix the login bug",
  );
  const mine = [sent("Add a dark mode"), sent("Make it blue too"), sent("Yes", { answers: "n1" })];
  // Your answer's wording isn't a request: the message it answered for is.
  expect(movedRequest(mine, { had: null, byIon: false })).toBe("Make it blue too");
  expect(movedRequest([...mine, moved("Make it blue too")], { had: "", byIon: false })).toBe(
    "Make it blue too",
  );
  // An ion thread: its first message is the ion's brief, never weighed; a move's kept request is.
  const thread = [sent("ion's brief"), sent("brief again", { handoff: true })];
  expect(movedRequest(thread, { had: "", byIon: true })).toBe("");
  expect(movedRequest([...thread, moved("Get the status note ready")], { byIon: true })).toBe(
    "Get the status note ready",
  );
  // A move kept before a new message of yours is an older task's.
  expect(movedRequest([sent("brief"), moved("Old task"), sent("New task")], { byIon: true })).toBe("");
});
