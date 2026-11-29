// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts, TOAST_MS, toast, Toasts } from "./toast.js";

// The user, 2026-11-29: "no error message or notification should linger in the settings that do not go away".
// A confirmation is a toast at the window's edge that leaves by itself, never a line left in the page.
describe("toasts", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    act(() => clearToasts());
    cleanup();
    vi.useRealTimers();
  });

  it("says a confirmation politely and leaves after its time", () => {
    render(<Toasts />);
    act(() => toast("Saved"));
    const box = screen.getByRole("status");
    expect(box.getAttribute("aria-live")).toBe("polite");
    expect(box.textContent).toContain("Saved");
    act(() => vi.advanceTimersByTime(TOAST_MS + 50));
    expect(screen.getByRole("status").textContent).not.toContain("Saved");
  });

  it("stays while the pointer is on it, and leaves after it goes", () => {
    render(<Toasts />);
    act(() => toast("Copied"));
    fireEvent.mouseEnter(screen.getByText("Copied"));
    act(() => vi.advanceTimersByTime(TOAST_MS * 3));
    expect(screen.queryByText("Copied")).not.toBeNull();
    fireEvent.mouseLeave(screen.getByText("Copied"));
    act(() => vi.advanceTimersByTime(TOAST_MS + 50));
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("stacks at most three, the oldest leaving first, and says the same thing once", () => {
    render(<Toasts />);
    act(() => {
      toast("Added");
      toast("Removed");
      toast("Removed");
      toast("Kept");
      toast("Restored");
    });
    expect(screen.queryByText("Added")).toBeNull();
    expect(screen.getAllByText("Removed")).toHaveLength(1);
    expect(screen.queryByText("Kept")).not.toBeNull();
    expect(screen.queryByText("Restored")).not.toBeNull();
  });
});
