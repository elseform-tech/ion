// @vitest-environment jsdom
import type { HarnessInfo } from "@ion/schema";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { BrainPopover } from "./BrainPopover.js";

afterEach(cleanup);

const opencode: HarnessInfo = {
  id: "opencode",
  label: "opencode",
  installed: true,
  signedIn: true,
  models: [{ id: "opencode-go/deepseek-v4.1-flash", label: "OpenCode Go/DeepSeek V4.1 Flash" }],
  defaultModel: null,
};
const brain = { harness: "opencode", model: "", effort: "" as const };
const footer = () => screen.getByRole("dialog").querySelector(".bp-f")?.textContent;

// Tour of PR #63 (coordinator, 2026-11-29): a new chat's popover said "Default · from this chat", but a new chat has no
// chat yet. Its footer says where the pick comes from: yours, or the agent's own.
it("a new chat's footer says your pick, never this chat", () => {
  render(
    <BrainPopover harnesses={[opencode]} brain={brain} picked onChange={() => {}} auto={{ on: false }} />,
  );
  expect(footer()).toBe("Default · from your pick");
});

it("a new chat not picked says the agent; an open chat's pick says this chat", () => {
  render(
    <BrainPopover
      harnesses={[opencode]}
      brain={brain}
      picked={false}
      onChange={() => {}}
      auto={{ on: false }}
    />,
  );
  expect(footer()).toBe("Default · from opencode");
  cleanup();
  render(<BrainPopover harnesses={[opencode]} brain={brain} picked onChange={() => {}} />);
  expect(footer()).toBe("Default · from this chat");
});
