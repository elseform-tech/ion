// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Rail } from "./Rail.js";

afterEach(cleanup);

// The lab's rail: Chats, then Ions as its transparent orbit glyph with a dot when something needs you.
describe("Rail", () => {
  it("draws Ions as the lab's glyph, with the needs dot only when something waits", () => {
    const setMode = vi.fn();
    const { container, rerender } = render(<Rail mode="chats" setMode={setMode} needs={2} />);
    const ions = screen.getByRole("button", { name: "Ions" });
    expect(ions.querySelector("canvas")).not.toBeNull();
    expect(ions.querySelector("svg")).toBeNull();
    expect((ions.querySelector(".dotb") as HTMLElement).hidden).toBe(false);
    fireEvent.click(ions);
    expect(setMode).toHaveBeenCalledWith("ions");
    rerender(<Rail mode="ions" setMode={setMode} needs={0} />);
    expect((container.querySelector(".dotb") as HTMLElement).hidden).toBe(true);
    expect(ions.classList.contains("on")).toBe(true);
  });
  // The lab's rail: Settings sits, at the bottom.
  it("opens Settings from the gear", () => {
    // User, Dec 2026: Home showed a profile without login.

    const setMode = vi.fn();
    render(<Rail mode="chats" setMode={setMode} needs={0} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.queryByTitle("You")).toBeNull();
    expect(setMode).toHaveBeenCalledWith("settings");
  });
  it("offers an app update immediately above Settings and starts it only on click", () => {
    const act = vi.fn();
    const props = { mode: "chats" as const, setMode: vi.fn(), needs: 0 };
    const { rerender } = render(<Rail {...props} />);
    expect(screen.queryByRole("button", { name: /update/i })).toBeNull();
    rerender(<Rail {...props} update={{ kind: "available", version: "1.2.3" }} onUpdate={act} />);
    const button = screen.getByRole("button", { name: "Update ion to 1.2.3" });
    expect(button.nextElementSibling).toBe(screen.getByRole("button", { name: "Settings" }));
    expect(act).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(act).toHaveBeenCalledOnce();
  });

  it("shows bytes-based progress without allowing another click, then offers restart", () => {
    const act = vi.fn();
    const props = { mode: "chats" as const, setMode: vi.fn(), needs: 0, onUpdate: act };
    const { rerender } = render(<Rail {...props} update={{ kind: "downloading", percent: 42 }} />);
    const progress = screen.getByRole("progressbar", { name: "Downloading ion update" });
    expect(progress.getAttribute("aria-valuenow")).toBe("42");
    expect(progress.textContent).toBe("42%");
    fireEvent.click(progress);
    expect(act).not.toHaveBeenCalled();
    rerender(<Rail {...props} update={{ kind: "downloading", percent: null }} />);
    expect(screen.getByRole("progressbar").hasAttribute("aria-valuenow")).toBe(false);
    rerender(<Rail {...props} update={{ kind: "ready" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Restart ion to finish update" }));
    expect(act).toHaveBeenCalledOnce();
  });

  it("shows a wait above Settings while the engine drains and allows a retry after a timeout", () => {
    const act = vi.fn();
    const props = { mode: "chats" as const, setMode: vi.fn(), needs: 0, onUpdate: act };
    const { rerender } = render(<Rail {...props} update={{ kind: "restarting" }} />);
    const waiting = screen.getByRole("progressbar", { name: "Waiting for ion to restart" });
    expect(waiting.nextElementSibling).toBe(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(waiting);
    expect(act).not.toHaveBeenCalled();
    const message = "Work is still running. Try again when it's done";
    rerender(<Rail {...props} update={{ kind: "ready", message }} />);
    fireEvent.click(screen.getByRole("button", { name: message }));
    expect(act).toHaveBeenCalledOnce();
  });

  // Plan 21 Task 4: the lab's Search sits under Ions, so a page tucked under More is one click away.
  it("opens Search from the rail", () => {
    const onSearch = vi.fn();
    render(<Rail mode="chats" setMode={() => {}} needs={0} onSearch={onSearch} />);
    const search = screen.getByRole("button", { name: "Search" });
    expect(search.title).toBe("Search  ⌘K");
    fireEvent.click(search);
    expect(onSearch).toHaveBeenCalled();
  });
});
