// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import type { IonInfo, NeedInfo } from "@ion/schema";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuestionCard } from "./QuestionCard.js";

afterEach(cleanup);

const chief: IonInfo = {
  ...{ ionId: "chief", name: "ion", color: null, harness: null, last: null },
  ...{ needs: 1, working: false, thinking: false, starred: false },
};
const card = {
  ...{ kind: "question" as const, needId: "n1", chatId: "c1", projectId: "payments-api" },
  question: "Allow `npm publish` for the payments SDK?",
  choices: ["Allow", "Deny"],
};
const need = { needId: "n1", chatId: "c1" } as NeedInfo;

// Plan 26 eval finding and commit review, 2026-11-30: a question waiting on you, shown in ion chief's thread, is
// answered by your click where it waits (need.answer with its own id), never by the ion.
describe("a question's card in an ion's thread", () => {
  it("answers it where it waits on your click, with its own id and choice", async () => {
    const call = vi.fn(async () => ({ ok: true }));
    const client = { call } as unknown as IonClient;
    render(<QuestionCard card={card} ion={chief} needs={[need]} client={client} />);
    expect(screen.getByText("Allow `npm publish` for the payments SDK?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 1, scope: "chat" }),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Deny" })).toBeNull());
  });

  it("says it's answered once it no longer waits, with nothing to click", () => {
    const client = { call: vi.fn() } as unknown as IonClient;
    render(<QuestionCard card={card} ion={chief} needs={[]} client={client} />);
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.getByText("Answered")).toBeTruthy();
  });
});
