// @vitest-environment jsdom
import tokens from "@ion/design-system/tokens.css?raw";
import lab from "@ion/design-system/lab.css?raw";
import app from "./src/app.css?raw";
import chat from "./src/chats/chat.css?raw";
import chats from "./src/chats/chats.css?raw";
import { afterEach, expect, it, vi } from "vitest";
import { IonChat } from "./src/ions/IonChat.js";
import { QuestionBox } from "./src/chats/QuestionBox.js";

import { createElement as h } from "react";
import { render, fireEvent, cleanup, waitFor } from "@testing-library/react";

afterEach(cleanup);
const styles = [tokens, lab, app, chat, chats].join("\n");
const word = "word".repeat(90);
const ion = { ionId: "chief", name: "ion chief", needs: 3 };
const needs = ["Check https://example.invalid/" + word, "Review `" + word + "`", "Choose " + word].map(
  (summary, i) => ({ summary, projectId: "storefront", chatId: "chat" + i, needId: "n" + i, kind: "ask" }),
);
// User report 2026-12-16: expanding Needs you widened ion chief. JSDOM checks CSS and focus, not geometry.
it.each([
  [900, 700, true],
  [900, 700, false],
  [1440, 900, true],
  [1440, 900, false],
])("bounds expanded questions in a %i×%i shell, sidebar %s", async (width, height, sidebar) => {
  const client = { call: vi.fn(async () => []), subscribe: async () => () => {} };
  const onOpenChat = vi.fn();
  const { container } = render(
    h(
      "div",
      { className: sidebar ? "win" : "win side-off", style: { width, height } },
      h("style", null, styles),
      h(
        "div",
        { className: "body" },
        h(
          "div",
          { className: "mode ions" },
          h(IonChat, { client, ion, ions: [ion], needs, chats: [], onOpenChat }),
        ),
      ),
    ),
  );
  const mini = container.querySelector(".pins.mini");
  expect(getComputedStyle(mini.querySelector(".peek")).textOverflow).toBe("ellipsis");
  mini.focus();
  fireEvent.click(mini);
  const rows = container.querySelectorAll(".pins > .pin");
  expect(rows).toHaveLength(3);
  // Dec 16 native tour: grid-item z-index covered the move grip and the bottom control covered Review.
  const frame = container.querySelector(".floating-needs");
  expect(getComputedStyle(frame).position).toBe("absolute");
  const layer = (node) => Number.parseInt(getComputedStyle(node).zIndex, 10) || 0;
  expect(layer(frame.querySelector(".needs-move"))).toBeGreaterThan(layer(frame.querySelector(".pins")));
  expect(Number.parseInt(getComputedStyle(frame).paddingBottom, 10)).toBeGreaterThanOrEqual(20);
  for (const row of rows) {
    expect(getComputedStyle(row).display).toBe("grid");
    expect(row.children).toHaveLength(3);
    const description = row.querySelector("button").getAttribute("aria-describedby");
    expect(document.getElementById(description)).toBe(row.querySelector(".g"));
    expect(getComputedStyle(row).gridTemplateColumns).toMatch(/minmax\(0(?:px)?,\s*1fr\)/);
    const summary = getComputedStyle(row.querySelector(".g b"));
    expect(summary.whiteSpace).not.toBe("nowrap");
    expect([summary.overflowWrap, getComputedStyle(row.querySelector(".g")).overflowWrap]).toContain(
      "anywhere",
    );
    expect(row.querySelector(".g b").textContent).toContain(word);
  }
  const button = container.querySelector(".pinh button");
  await waitFor(() => expect(document.activeElement).toBe(button));
  fireEvent.click(rows[1].querySelector("button"));
  expect(client.call).toHaveBeenCalledWith("needs.question", { needId: "n1" });
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(document.activeElement.matches(".pins.mini")).toBe(true));
});

it("keeps the palette flex layout and wraps long question options", () => {
  const { container } = render(
    h(
      "div",
      null,
      h("style", null, styles),
      h("div", { className: "pbox" }, h("div", { className: "pin" }, h("input"))),
      h(QuestionBox, {
        question: needs[1].summary,
        options: [{ label: word, consequence: needs[0].summary }],
        keys: "focus",
        typed: false,
        busy: false,
        error: null,
        onPick: vi.fn(),
      }),
    ),
  );
  expect(getComputedStyle(container.querySelector(".pbox > .pin")).display).toBe("flex");
  for (const selector of [".qtext", ".qopt .lab", ".qopt .why"]) {
    const element = container.querySelector(selector);
    expect(element.textContent).toContain(word);
    expect(getComputedStyle(element).overflowWrap).toBe("anywhere");
  }
});
