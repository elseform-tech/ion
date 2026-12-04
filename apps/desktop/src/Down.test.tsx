// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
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
