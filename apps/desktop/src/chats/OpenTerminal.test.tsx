// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { hit } from "../hotkeys.js";
import { ToolsPanel } from "./ToolsPanel.js";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("./TerminalPanel.js", () => ({
  TerminalPanel: ({ chatId }: { chatId: string }) => (
    <div role="region" aria-label={`Terminal for ${chatId}`} />
  ),
}));
afterEach(cleanup);

// The user, 2026-12-05: open the shell inside the app instead of launching a system window.
it("shows the chat's terminal inside its workspace and retains it across tabs", async () => {
  const call = vi.fn().mockResolvedValue({ ok: true });
  render(<ToolsPanel diff={null} error={null} client={{ call } as unknown as IonClient} chatId="chat" />);
  expect(screen.queryByRole("region", { name: "Terminal for chat" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
  const terminal = await screen.findByRole("region", { name: "Terminal for chat" });
  expect(terminal.closest("aside[aria-label=Changes]")).not.toBeNull();
  expect(call).not.toHaveBeenCalledWith("chat.openTerminal", { chatId: "chat" });
  fireEvent.click(screen.getByRole("tab", { name: "Changes" }));
  expect(screen.queryByRole("region", { name: "Terminal for chat" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Terminal" }));
  expect(screen.getByRole("region", { name: "Terminal for chat" })).toBe(terminal);
});

// The user, 2026-12-05: shell keys must stay with the integrated terminal.
it("keeps shell shortcuts from controlling Ion when the terminal has focus", () => {
  const screen = document.createElement("div");
  screen.className = "worktree-terminal-screen";
  const target = screen.appendChild(document.createElement("textarea"));
  const ctrlB = { key: "b", metaKey: false, ctrlKey: true, shiftKey: false };
  expect(hit("sidebar", ctrlB)).toBe(true);
  expect(hit("sidebar", Object.assign({}, ctrlB, { target }))).toBe(false);
});
