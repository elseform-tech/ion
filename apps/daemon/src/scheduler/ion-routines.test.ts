import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, loadUserConfig, saveUserConfig } from "@ion/config";
import { expect, it, vi } from "vitest";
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

// PR #119 review: one unsupported interval blocked an unrelated Friday reminder in the same request.
it("checks mixed reminder requests against their action and timing", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-mixed-reminders-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const unsupported = "Remind me every three days to submit invoices";
  const allowed = "remind me on Friday to renew the domain";
  const friday = { when: "2027-01-08 09:00", text: "Renew the domain" };
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 3, 12));
  try {
    for (const request of [
      `${unsupported}. Also ${allowed}.`,
      `${allowed}; ${unsupported}.`,
      `${unsupported}, and ${allowed}.`,
      `${unsupported}, and on Friday to renew the domain.`,
      "Remind me every three days to renew the domain. Also remind me on Friday to renew the domain.",
    ]) {
      const access = { configFile, owner: "chief", request };
      for (const input of [
        { when: "daily 09:00", text: "Submit invoices" },
        { when: "daily 09:00", text: "Check something else" },
        { ...friday, when: "daily 09:00" },
        { ...friday, when: "fri 09:00" },
        { ...friday, when: "2027-01-09 09:00" },
      ])
        expect(() => saveIonRoutine(access, input)).toThrow(/every few days|requested time/);
      expect(saveIonRoutine(access, friday).repeat).toBeUndefined();
    }
    const declined =
      "Remind me every three days to renew the domain. Also remind me to renew the domain, but not on Friday.";
    expect(() => saveIonRoutine({ configFile, owner: "chief", request: declined }, friday)).toThrow(
      /every few days|requested time/,
    );
    expect(loadUserConfig(configFile).config.routines?.entries).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["on Friday at 9pm", "2027-01-08 09:00", "2027-01-08 21:00"],
  ["on Friday at 9:30pm", "2027-01-08 09:00", "2027-01-08 21:30"],
  ["tomorrow", "2027-01-08 09:00", "2027-01-04 09:00"],
  ["tomorrow at noon", "2027-01-04 09:00", "2027-01-04 12:00"],
  ["tomorrow at midnight", "2027-01-04 09:00", "2027-01-04 00:00"],
  ["in two hours", "in 121m", "in 120m"],
])("honors the time the user gave for an independent reminder (%s)", (time, wrong, right) => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-mixed-reminders-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const request = `Remind me every three days to submit invoices, and ${time} to renew the domain.`;
  const access = { configFile, owner: "chief", request };
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 3, 12));
  try {
    expect(() => saveIonRoutine(access, { when: wrong, text: "Renew the domain" })).toThrow();
    expect(saveIonRoutine(access, { when: right, text: "Renew the domain" }).repeat).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
