import type { IonClient } from "@ion/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { answerAndFollow } from "./needs.js";

afterEach(() => vi.restoreAllMocks());

// Security review, 2026-11-29: after answering ion's sandbox question, `ion answer` waited for the chat to go on and
// then said "The chat goes on later." Nothing follows that answer: it says Answered and ends.
describe("ion answer", () => {
  it("answers ion's sandbox question without waiting for the chat", async () => {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const call = vi.fn(async (cmd: string) =>
      cmd === "needs.list" ? [{ needId: "n1", chatId: "c1", sandbox: true }] : { ok: true },
    );
    const subscribe = vi.fn();
    const c = { call, subscribe } as unknown as IonClient;
    expect(await answerAndFollow(c, "n1", { choice: 1 }, "chat")).toBe(0);
    expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 1, scope: "chat" });
    expect(subscribe).not.toHaveBeenCalled();
    expect(out.mock.calls.map((x) => String(x[0]))).toEqual(["Answered\n"]);
  });
});
