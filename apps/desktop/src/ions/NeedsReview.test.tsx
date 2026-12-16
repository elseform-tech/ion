// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import { EV, type NeedInfo } from "@ion/schema";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NeedsReview } from "./NeedsReview.js";

afterEach(cleanup);

const need: NeedInfo = {
  needId: "n1",
  chatId: "c",
  runId: "r",
  projectId: "shop",
  kind: "ask",
  summary: "Preview",
  detail: null,
  raisedAt: "",
};
const event = {
  chatId: "c",
  runId: "r",
  type: EV.needRaised,
  data: {
    needId: "n1",
    kind: "ask",
    summary: "Allow access to `~/sample`?",
    sandbox: true,
    noRemember: true,
    detail: "Only this folder",
    wants: { who: "sample", items: [{ op: "read", target: "~/sample", risky: true }] },
    choices: [
      { label: "Allow once", consequence: "Just this time" },
      { label: "No", consequence: "Stay blocked" },
    ],
  },
};
function review(call: ReturnType<typeof vi.fn>) {
  return render(<NeedsReview client={{ call } as unknown as IonClient} need={need} />);
}

// User report, 2026-12-16: Needs you must review the selected request with the chat's scope and risk.
it("opens only the exact pending action and scopes shortcuts to its own controls", async () => {
  const call = vi.fn().mockResolvedValueOnce(event).mockResolvedValue({ ok: true });
  const { container } = review(call);
  expect(call).toHaveBeenCalledWith("needs.question", { needId: "n1" });
  const allow = await screen.findByRole("button", { name: /Allow once/ });
  expect(container.querySelector(".qtext code.risky")?.textContent).toBe("~/sample");
  expect(screen.getByText("Only this folder")).toBeTruthy();
  expect(screen.getByText("Just this time")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByLabelText("Always for this project")).toBeNull();
  fireEvent.keyDown(document.body, { key: "1" });
  fireEvent.keyDown(document.body, { key: "Enter" });
  expect(call).toHaveBeenCalledTimes(1);
  allow.focus();
  fireEvent.keyDown(allow, { key: "2" });
  expect(document.activeElement?.textContent).toContain("No");
  fireEvent.keyDown(document.activeElement!, { key: "Enter" });
  expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 2, scope: "chat" });
});

it.each([
  { ...event, chatId: "other" },
  { ...event, runId: "old" },
  { ...event, data: { ...event.data, needId: "n2" } },
  { ...event, data: { ...event.data, heldFor: "other" } },
  { ...event, type: EV.needResolved },
])("never offers a stale or hidden action %#", async (response) => {
  review(vi.fn().mockResolvedValue(response));
  await screen.findByRole("alert");
  expect(screen.queryByRole("button")).toBeNull();
});

it("hides backend error details when the question has gone", async () => {
  review(vi.fn().mockRejectedValue(new Error("internal data")));
  const error = await screen.findByRole("alert");
  expect(error.textContent).not.toContain("internal data");
});

it("ignores an earlier review that arrives after switching questions", async () => {
  let finish!: (value: typeof event) => void;
  const first = new Promise<typeof event>((resolve) => {
    finish = resolve;
  });
  const call = vi
    .fn()
    .mockReturnValueOnce(first)
    .mockResolvedValue({
      ...event,
      data: { ...event.data, needId: "n2", summary: "Current request?" },
    });
  const client = { call } as unknown as IonClient;
  const { rerender } = render(<NeedsReview client={client} need={need} />);
  expect(screen.getByRole("status")).toBeTruthy();
  rerender(<NeedsReview client={client} need={{ ...need, needId: "n2" }} />);
  await screen.findByText("Current request?");
  await act(async () => {
    finish(event);
    await first;
  });
  expect(screen.getByText("Current request?")).toBeTruthy();
});
