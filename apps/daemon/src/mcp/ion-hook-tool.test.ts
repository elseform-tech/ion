import { describe, expect, it, vi } from "vitest";
import { proposeHook } from "./ion-hook-tool.js";

// Plan 24 Task 6 (the user, 2026-11-28): asking ion for a hook raises a one-click confirm; ions stay read-only, so
// nothing is added until the user clicks Add.

const scope = { kind: "ion" as const, ionId: "chief", projects: [], turnId: "t" };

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
    expect(await act()).toMatch(/^Added the hook "notes"/);
    expect(addHook).toHaveBeenCalledWith({ name: "notes", event: "turn.ended", run: "say done" });
  });

  it("never in a report, never with nobody to ask", () => {
    const args = { name: "n", event: "tool.after" as const, run: "true" };
    expect(() =>
      proposeHook({ scope: { ...scope, report: true }, confirm: vi.fn(), addHook: vi.fn() }, args),
    ).toThrow("Not in a report");
    expect(() => proposeHook({ scope }, args)).toThrow("Can't ask the user here");
  });
});
