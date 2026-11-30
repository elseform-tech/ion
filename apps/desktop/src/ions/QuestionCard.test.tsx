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
    expect(screen.getByRole("group", { name: "Question" }).textContent).toContain(
      "Allow npm publish for the payments SDK?",
    );
    fireEvent.click(screen.getByRole("button", { name: /Allow/ }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 1, scope: "chat" }),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: /Deny/ })).toBeNull());
  });

  // The question box redesign (the user, 2026-11-30): the same box as the chat's, one component for both.
  it("is drawn as the chat's box: highlights, numbered options with their one line, Recommended", () => {
    const client = { call: vi.fn() } as unknown as IonClient;
    const rich = {
      ...card,
      choices: [{ label: "Allow", consequence: "It's published now.", recommended: true }, { label: "Deny" }],
    };
    const { container } = render(<QuestionCard card={rich} ion={chief} needs={[need]} client={client} />);
    expect(container.querySelector(".qtext code")?.textContent).toBe("npm publish");
    const opts = [...container.querySelectorAll(".qopt")];
    expect(opts.map((o) => o.querySelector(".n")?.textContent)).toEqual(["1", "2"]);
    expect(opts.map((o) => o.querySelector(".why")?.textContent ?? null)).toEqual([
      "It's published now.",
      null,
    ]);
    expect(opts[0]!.querySelector(".rec")).toBeTruthy();
    // A call's question takes no words; an agent's does.
    expect(screen.queryByLabelText("Your own answer")).toBeNull();
  });

  it("a number pressed twice inside the card answers it; keys elsewhere don't", async () => {
    const call = vi.fn(async () => ({ ok: true }));
    const { container } = render(
      <QuestionCard card={card} ion={chief} needs={[need]} client={{ call } as unknown as IonClient} />,
    );
    fireEvent.keyDown(document.body, { key: "2" });
    fireEvent.keyDown(document.body, { key: "2" });
    expect(call).not.toHaveBeenCalled();
    const box = container.querySelector(".qbox")!;
    fireEvent.keyDown(box, { key: "2" });
    expect(call).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "2" });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 2, scope: "chat" }),
    );
    expect(await screen.findByText("Deny")).toBeTruthy();
  });

  it("takes your own words when the question does", async () => {
    const call = vi.fn(async () => ({ ok: true }));
    render(
      <QuestionCard
        card={{ ...card, typed: true }}
        ion={chief}
        needs={[need]}
        client={{ call } as unknown as IonClient}
      />,
    );
    const box = screen.getByLabelText("Your own answer");
    fireEvent.change(box, { target: { value: "Publish it as a beta" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", {
        needId: "n1",
        text: "Publish it as a beta",
        scope: "chat",
      }),
    );
    expect(await screen.findByText("Publish it as a beta")).toBeTruthy();
  });

  it("says it's answered once it no longer waits, with nothing to click", () => {
    const client = { call: vi.fn() } as unknown as IonClient;
    render(<QuestionCard card={card} ion={chief} needs={[]} client={client} />);
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.getByText("Answered")).toBeTruthy();
  });
});
