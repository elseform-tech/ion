// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ToolsPanel } from "./ToolsPanel.js";

afterEach(cleanup);

it("opens the chat's worktree from the workspace without selecting another tab", async () => {
  const call = vi.fn().mockResolvedValue({ ok: true });
  render(<ToolsPanel diff={null} error={null} client={{ call } as unknown as IonClient} chatId="chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Open Terminal Here" }));
  expect(call).toHaveBeenCalledWith("chat.openTerminal", { chatId: "chat" });
  expect(screen.getByRole("tab", { name: "Changes" }).getAttribute("aria-selected")).toBe("true");
  await screen.findByRole("button", { name: "Open Terminal Here" });
});

it("shows a launch failure beside the workspace controls", async () => {
  const call = vi.fn().mockRejectedValue(new Error("Unavailable"));
  render(<ToolsPanel diff={null} error={null} client={{ call } as unknown as IonClient} chatId="chat" />);
  fireEvent.click(screen.getByRole("button", { name: "Open Terminal Here" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Couldn't open Terminal");
});
