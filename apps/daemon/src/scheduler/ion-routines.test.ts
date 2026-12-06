import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, loadUserConfig, saveUserConfig } from "@ion/config";
import { expect, it } from "vitest";
import { addWorkRoutine, saveIonRoutine } from "./ion-routines.js";

// PR #119: the live ion turned a build-failure reminder into a worker scheduled for every failed chat.
it("requires the user to request the actual event before saving project work", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-reminder-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [{ id: "shop", path: "/p/shop", starred: false }],
  });
  const access = { configFile, owner: "shop" };
  const work = { name: "Build check", when: "on chat-failed", text: "Inspect the shop build" };
  const requests = [
    "Remind me when the shop build fails.",
    "Can you remind me when the shop build fails?",
    "Notify me once the shop build has failed.",
    "When a chat fails, remind me to inspect the shop build.",
    "Don't run a build check when a chat fails.",
    "Can you check whether you can notify me when a chat fails?",
    "Run the shop build check when a chat fails. Do not schedule it.",
    "Remind me when the shop build fails. Also remind me on Friday to renew the domain.",
  ];
  for (const request of requests)
    expect(() => addWorkRoutine({ ...access, request }, work)).toThrow(/chat fails/i);
  expect(loadUserConfig(configFile).config.projects[0]?.routines ?? []).toEqual([]);

  const mixed = { ...access, request: requests.at(-1) };
  const reminder = saveIonRoutine(mixed, { when: "fri 09:00", text: "Renew the domain" });
  expect(reminder.text).toBe("Renew the domain");
  const approved = {
    ...access,
    request: "After each failed chat, inspect the shop build and tell me what happened.",
  };
  expect(() => addWorkRoutine(approved, work)).not.toThrow();
});
