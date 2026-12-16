import { describe, expect, it, vi } from "vitest";
import { proposeHook } from "./ion-hook-tool.js";

// Plan 24 Task 6 (the user, 2026-11-28): asking ion for a hook raises a one-click confirm; ions stay read-only, so
// nothing is added until the user clicks Add.

const scope = {
  kind: "ion" as const,
  ionId: "chief",
  projects: [],
  turnId: "t",
  request: "Add a hook that says done when a turn ends.",
};

describe("propose_hook", () => {
  it("asks first; only the click adds the hook", async () => {
    const confirm = vi.fn();
    const addHook = vi.fn(async () => {});
    const said = proposeHook(
      { scope, confirm, addHook },
      { name: "notes", event: "turn.ended", run: "say done" },
    );
    expect(said).toBe('Asked the user: Add the hook "notes", when a turn ends: `say done`?');
    expect(addHook).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith("chief", expect.objectContaining({ yes: "Add" }));
    const act = confirm.mock.lastCall![1].act as () => Promise<string>;
    // Dec 16: the confirmation linked to the retired Tools page.
    expect(await act()).toBe('Added the hook "notes".');
    expect(addHook).toHaveBeenCalledWith({ name: "notes", event: "turn.ended", run: "say done" });
  });

  // PR #119: a live Ion proposed an executable hook for an unsupported reminder.
  it("does not turn a reminder into a hook unless the user asks for a hook", () => {
    const confirm = vi.fn();
    const addHook = vi.fn();
    const args = { name: "notes", event: "run.failed" as const, run: "true" };
    for (const request of [
      "Remind me when storefront build fails",
      "Remind me to add a hook when the build fails",
      "Let me know when the storefront build fails",
      "Don't add a hook. Notify me when the build fails",
      "Send me an alert when the storefront build fails",
      "Add a hook. Actually, don't add one. Just notify me when the build fails.",
    ])
      expect(() => proposeHook({ scope: { ...scope, request }, confirm, addHook }, args)).toThrow(
        "Hooks need a separate request",
      );
    expect(confirm).not.toHaveBeenCalled();
    expect(addHook).not.toHaveBeenCalled();
    for (const request of [
      "Add a hook to notify me when storefront chat fails",
      "Notify me when the chat fails using a hook. Please add the hook.",
    ])
      expect(proposeHook({ scope: { ...scope, request }, confirm, addHook }, args)).toMatch(
        /^Asked the user/,
      );
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  // PR #119 review: direct hook requests with a conversational introduction were rejected.
  it("offers a confirmation for a direct hook request with an introduction", () => {
    const confirm = vi.fn();
    const addHook = vi.fn();
    const request = "I want you to add a hook that runs say done when a turn ends.";
    const args = { name: "notes", event: "turn.ended" as const, run: "say done" };
    expect(proposeHook({ scope: { ...scope, request }, confirm, addHook }, args)).toMatch(/^Asked the user/);
    expect(confirm).toHaveBeenCalledOnce();
    expect(addHook).not.toHaveBeenCalled();
  });

  it("never in a report, never with nobody to ask", () => {
    const args = { name: "n", event: "tool.after" as const, run: "true" };
    expect(() =>
      proposeHook({ scope: { ...scope, report: true }, confirm: vi.fn(), addHook: vi.fn() }, args),
    ).toThrow("Not in a report");
    expect(() => proposeHook({ scope }, args)).toThrow("Can't ask the user here");
  });
});
