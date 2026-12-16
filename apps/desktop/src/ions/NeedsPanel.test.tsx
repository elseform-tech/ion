// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { CardProps } from "./IonCards.js";
import { NeedsPanel } from "./NeedsPanel.js";

// Dec 16, user report: chat titles hid approvals and pending inputs in chief.
it("shows pending decisions without disclosing raw calls or repeating answered clarifications", async () => {
  const client = { call: vi.fn(async () => ({ ok: true })) };
  const props = {
    client,
    ion: { ionId: "chief" },
    chats: [],
    needs: [
      {
        needId: "a",
        chatId: "one",
        sandbox: true,
        summary: "sensitive command",
        kind: "ask",
        detail: "secret",
      },
    ],
    confirmations: [{ suggestionId: "s", ionId: "shop", question: "Save this routine?", yes: "Save" }],
    items: ["q", "done"].map((id) => ({
      kind: "ion",
      id,
      text: id === "q" ? "Which region?" : "Answered already",
      card: { kind: "verification", projectId: "shop", clarification: "question" },
    })),
    answeredIds: new Set(["done"]),
  } as unknown as Parameters<typeof NeedsPanel>[0] & CardProps;
  const { container, rerender } = render(<NeedsPanel {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /^Needs you/ }));
  expect(container.textContent).not.toMatch(/sensitive|secret|Answered already/);
  expect(screen.getByText("Which region?")).toBeTruthy();
  expect(screen.getByText(/sandbox access/i)).toBeTruthy();
  const row = screen.getByText("Save this routine?").closest(".pin") as HTMLElement;
  fireEvent.click(within(row).getByRole("button"));
  expect(client.call).not.toHaveBeenCalled();
  expect(container.querySelector(".pins")?.textContent).toMatch(/shop/i);
  const review = screen.getByRole("button", { name: "Save" });
  fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  // QA, Dec 16: the collapsed label named another approval than the one about to reopen.
  expect(container.querySelector(".mini .peek")?.textContent).toMatch(/Save this routine.*shop/i);
  fireEvent.click(screen.getByRole("button", { name: /^Needs you/ }));
  expect(screen.getByRole("button", { name: "Save" })).toBe(review);
  expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  rerender(<NeedsPanel {...props} confirmations={[]} />);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});
