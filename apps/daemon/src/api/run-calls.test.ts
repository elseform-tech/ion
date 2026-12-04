import { PLUGIN_COMMANDS } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { runRefusal } from "./run-calls.js";

// Plan 24 Task 6 (the user, 2026-11-28): every plugin setting, the refuse-if-it-fails switch too, is yours alone; a
// chat's agent can't change ion's plugins or its config.

describe("a chat's agent and plugins", () => {
  it("is refused every plugin command", () => {
    for (const cmd of PLUGIN_COMMANDS) expect(runRefusal(cmd)).toBe("A chat's agent can't do that");
  });
});

it("keeps opening a desktop terminal out of the run-key API", () => {
  expect(runRefusal("chat.openTerminal")).toBe("A chat's agent can't do that");
});
