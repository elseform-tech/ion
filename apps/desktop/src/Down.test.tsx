// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Down } from "./Down.js";

afterEach(cleanup);

// The installed app bundles ion; don't send its users to a development checkout.
describe("Down", () => {
  it("the packaged app offers retry without asking for developer tools", () => {
    render(<Down onRetry={() => {}} packaged />);
    expect(screen.getByText("ion couldn't start")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(/pnpm|daemon start/)).toBeNull();
  });

  it("elsewhere, how to start it", () => {
    render(<Down onRetry={() => {}} />);
    expect(screen.getByText("ion daemon start")).toBeTruthy();
    expect(screen.queryByText(/doesn't include ion/)).toBeNull();
  });
});

describe("Starting ion", () => {
  it.each([
    ["starting", "Starting the local engine…"],
    ["connecting", "Connecting to ion…"],
  ] as const)("announces %s without inventing a percentage", (stage, label) => {
    render(<Down onRetry={() => {}} stage={stage} packaged />);
    expect(screen.getByRole("status").textContent).toBe(label);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers a working retry after the startup failed", () => {
    const retry = vi.fn();
    render(<Down onRetry={retry} packaged />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
