import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, loadUserConfig, saveUserConfig } from "@ion/config";
import { expect, it, vi } from "vitest";
import { addWorkRoutine, changeWorkRoutine, saveIonRoutine } from "./ion-routines.js";

// PR #119: one live reply omitted weekly recurrence, and another treated the weekdays as a range.
it("reports the supported hourly interval when a schedule is rejected", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-hourly-reminder-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const access = { configFile, owner: "chief" };
  expect(() => saveIonRoutine(access, { when: "every 24h", text: "Renew the domain" })).toThrow(
    /weekly schedule.*mon 09:00 for Mondays.*1–23 hours/,
  );
  expect(saveIonRoutine(access, { when: "every 23h", text: "Renew the domain" }).repeat).toBe("every 23h");
});

// PR #119: OpenCode saved "on Friday" as "Fridays", a recurring reminder.
it.each([
  ["Remind me on Friday to renew the domain.", "2027-01-08 09:00"],
  ["Can you remind me this Friday to renew the domain?", "2027-01-08 09:00"],
  ["Please remind me next Friday to renew the domain.", "2027-01-08 09:00"],
  ["Remind me tomorrow to renew the domain.", "2027-01-04 09:00"],
  ["Remind me on January 8 to renew the domain.", "2027-01-08 09:00"],
  ["Remind me on January 8th to renew the domain.", "2027-01-08 09:00"],
  ["For the domain, remind me on Friday to renew it.", "2027-01-08 09:00"],
  ["On Friday, remind me to renew the domain.", "2027-01-08 09:00"],
])("keeps a date-only reminder to one occurrence (%s)", (request, when) => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-one-time-reminder-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const access = { configFile, owner: "chief", request };
  const text = "Renew the domain";
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 3, 12));
  try {
    expect(() => saveIonRoutine(access, { when: "fri 09:00", text })).toThrow(/one-time date/i);
    expect(() => saveIonRoutine(access, { when: "daily 09:00", text })).toThrow(/one-time date/i);
    expect(loadUserConfig(configFile).config.routines?.entries ?? []).toEqual([]);
    expect(saveIonRoutine(access, { when, text }).repeat).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

it.each(["every Friday", "on Friday each week"])("keeps an explicitly weekly reminder (%s)", (day) => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-weekly-reminder-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const request = `Remind me ${day} to renew the domain.`;
  const access = { configFile, owner: "chief", request };
  expect(saveIonRoutine(access, { when: "fri 09:00", text: "Renew the domain" }).repeat).toBe("fri 09:00");
});

// PR #119 review: the same action can have separate one-time and recurring requests.
it("keeps the recurrence with the clause that authorized it", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-mixed-weekly-reminder-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const request =
    "Remind me on Friday to check the invoices; also remind me every Monday to check the invoices.";
  const access = { configFile, owner: "chief", request };
  const text = "Check the invoices";
  expect(() => saveIonRoutine(access, { when: "fri 09:00", text })).toThrow(/one-time date/i);
  expect(() => saveIonRoutine(access, { when: "daily 09:00", text })).toThrow(/one-time date/i);
  expect(loadUserConfig(configFile).config.routines?.entries ?? []).toEqual([]);
  expect(saveIonRoutine(access, { when: "mon 09:00", text }).repeat).toBe("mon 09:00");
});

// PR #119 review: "weekly" can describe the report rather than how often to remind the user.
it("keeps a date-only reminder for a weekly report", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-weekly-report-reminder-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const request = "Remind me on Friday to check the weekly report.";
  expect(() =>
    saveIonRoutine(
      { configFile, owner: "chief", request },
      { when: "fri 09:00", text: "Check the weekly report" },
    ),
  ).toThrow(/one-time date/i);
});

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
    "When a chat fails, just remind me to inspect the shop build.",
    "Only notify me when a chat fails.",
    "Send me an alert when a chat fails.",
    "Ping me when a chat fails.",
    "When a chat fails, send a notification.",
    "When a chat fails, post a notification in the shop build channel.",
    "Send me a Slack message about the shop build when a chat fails.",
    "When a chat fails, build the shop build dashboard.",
    "Don't run a build check when a chat fails.",
    "Can you check whether you can notify me when a chat fails?",
    "Run the shop build check when a chat fails. Do not schedule it.",
    "When a chat fails, build the documentation, but do not schedule a routine.",
    "Remind me when the shop build fails. Also remind me on Friday to renew the domain.",
  ];
  for (const request of requests)
    expect(() => addWorkRoutine({ ...access, request }, work)).toThrow(/chat fails/i);
  expect(loadUserConfig(configFile).config.projects[0]?.routines ?? []).toEqual([]);

  const mixed = { ...access, request: requests.at(-1) };
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 3, 12));
  try {
    const reminder = saveIonRoutine(mixed, { when: "2027-01-08 09:00", text: "Renew the domain" });
    expect(reminder.text).toBe("Renew the domain");
  } finally {
    vi.useRealTimers();
  }
  const approved = {
    ...access,
    request: "After each failed chat, inspect the shop build and tell me what happened.",
  };
  expect(() => addWorkRoutine(approved, work)).not.toThrow();
});

// PR #119 review: explicit event work also accepts quoted commands and executable paths.
it.each([
  "build the documentation",
  "lint the docs",
  "generate the changelog",
  "deploy the preview",
  "run `pnpm test`",
  "run ./scripts/check.sh",
  "run 'bin/check'",
])("accepts explicit event work to %s", (text) => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-action-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [{ id: "shop", path: "/p/shop", starred: false }],
  });
  const access = { configFile, owner: "shop", request: `When a chat finishes, ${text}.` };
  expect(() =>
    addWorkRoutine(access, { name: "Project work", when: "on chat-finished", text }),
  ).not.toThrow();
});

// PR #119 native QA: Luna used a sentence as the command brief, including its final period.
it("keeps the approved event command when the brief ends with a period", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-sentence-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [
      { id: "storefront", path: "/p/storefront", starred: false },
      { id: "docs", path: "/p/docs", starred: false },
    ],
  });
  const work = {
    projectId: "storefront",
    name: "Project tests",
    when: "on chat-finished",
    text: "Run `pnpm test`.",
  };
  const access = { configFile, owner: "chief", routineProject: "storefront" };
  expect(() =>
    addWorkRoutine({ ...access, request: "In docs, when a chat finishes, run `pnpm test`." }, work),
  ).toThrow(/chat finishes/i);
  for (const request of [
    "When a chat finishes, run `pnpm test`.",
    "Yes. In storefront, when a chat finishes, run `pnpm test`.",
    "In storefront, whenever a chat finishes successfully, run `pnpm test`.",
  ]) {
    expect(() => addWorkRoutine({ ...access, request }, work)).not.toThrow();
  }
  expect(loadUserConfig(configFile).config.projects[0]?.routines).toMatchObject([
    { when: work.when, text: work.text },
  ]);
});

// PR #119 review: the request's sentence-ending period was lost before comparing the unquoted brief.
it("accepts sentence punctuation in unquoted event commands without changing the command", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-sentence-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [{ id: "shop", path: "/p/shop", starred: false }],
  });
  const access = { configFile, owner: "shop" };
  const request = "When a chat finishes, run pnpm test.";
  const work = { name: "Run tests", when: "on chat-finished", text: "Run pnpm test." };
  for (const text of [
    "Run pnpm lint.",
    "Run pnpm test --watch.",
    "Run `pnpm test.`.",
    "Run pnpm test. Also run pnpm lint.",
  ]) {
    expect(() => addWorkRoutine({ ...access, request }, { ...work, text })).toThrow(/chat finishes/i);
  }
  expect(() => addWorkRoutine({ ...access, request: request.slice(0, -1) }, work)).toThrow(/chat finishes/i);
  for (const otherClause of [
    "Run pnpm test when a chat finishes.",
    "When a chat finishes, run pnpm test and notify me.",
    "When a chat finishes, run pnpm test and tell me you had to run pnpm test.",
  ]) {
    expect(() => addWorkRoutine({ ...access, request: otherClause }, work)).toThrow(/chat finishes/i);
  }
  expect(() => addWorkRoutine({ ...access, request }, work)).not.toThrow();
});

// PR #119 review: command punctuation belongs to the quoted command.
it("keeps punctuation inside the approved event command", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-punctuation-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [{ id: "shop", path: "/p/shop", starred: false }],
  });
  const access = { configFile, owner: "shop" };
  const when = "on chat-finished";
  const command = 'Run `printf "A; B! C? D. E"; printf F`.';
  const request = `When a chat finishes, ${command}`;
  expect(() =>
    addWorkRoutine(
      { ...access, request: 'Run `printf "when a chat finishes; keep this text"`.' },
      { name: "Print fixture", when, text: 'Run `printf "when a chat finishes; keep this text"`.' },
    ),
  ).toThrow(/chat finishes/i);
  expect(() =>
    addWorkRoutine({ ...access, request }, { name: "Print fixture", when, text: "Run `printf F`." }),
  ).toThrow(/chat finishes/i);
  expect(() =>
    addWorkRoutine({ ...access, request }, { name: "Print fixture", when, text: command }),
  ).not.toThrow();
});

// PR #119 review: a project name between the event and the action hid an explicit work request.
it("keeps the chat event in the named project", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-project-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [
      { id: "shop", name: "Online Shop", path: "/p/shop", starred: false },
      { id: "docs", path: "/p/docs", starred: false },
    ],
  });
  const access = { configFile, owner: "chief", routineProject: "shop" };
  const work = { name: "Docs build", when: "on chat-finished", text: "Build the documentation" };
  for (const request of [
    "Build the documentation when a chat finishes in docs.",
    "Build the documentation when a chat finishes (in docs).",
    "Build the documentation when a chat finishes — in docs.",
    "Build the documentation when a chat finishes, in docs.",
    "Build the documentation when a chat finishes for docs.",
    "When a docs chat finishes, build the documentation.",
    "Build the documentation when a chat finishes in shop.v2.",
    "When a chat finishes in shop, remind me to build the documentation.",
    "When a chat finishes in shop, should I build the documentation?",
    "Build the documentation when a chat finishes in shop or docs.",
  ])
    expect(() => addWorkRoutine({ ...access, request }, work)).toThrow(/chat finishes/i);
  expect(loadUserConfig(configFile).config.projects.every((project) => !project.routines?.length)).toBe(true);

  for (const request of [
    "When a chat finishes in shop, build the documentation.",
    "When a chat finishes in the Online Shop project, build the documentation.",
    "When an Online Shop chat finishes, build the documentation.",
    "Build the documentation when a chat finishes in Online Shop.",
  ])
    expect(() => addWorkRoutine({ ...access, request }, work)).not.toThrow();
  const [shop, docs] = loadUserConfig(configFile).config.projects;
  expect(shop?.routines).toMatchObject([{ when: work.when, text: work.text }]);
  expect(docs?.routines ?? []).toEqual([]);
});

// PR #119 review: changing the trigger also needs permission to run the selected routine.
it("keeps a notification from retiming an existing work routine", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-retime-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [{ id: "shop", path: "/p/shop", starred: false }],
  });
  const access = { configFile, owner: "shop" };
  addWorkRoutine(
    { ...access, request: "Inspect the shop build" },
    {
      name: "Shop build inspection",
      text: "Inspect the shop build",
      when: "mon 09:00",
    },
  );
  const id = "shop/shop-build-inspection";
  const when = "on chat-failed";
  expect(() =>
    changeWorkRoutine(
      { ...access, request: "Drop me a note about the shop build when a chat fails." },
      id,
      when,
    ),
  ).toThrow(/chat fails/i);
  expect(loadUserConfig(configFile).config.projects[0]?.routines?.[0]?.when).toBe("mon 09:00");
  expect(() =>
    changeWorkRoutine(
      { ...access, request: "When a chat fails in shop, run the shop build inspection." },
      id,
      when,
    ),
  ).not.toThrow();
});

// PR #119 review: accepting a quoted action must keep its command and the routine it names.
it("keeps the approved command and routine when scheduling from a chat event", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-command-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [{ id: "shop", path: "/p/shop", starred: false }],
  });
  const access = { configFile, owner: "shop" };
  const buildChecks = { name: "Build checks", when: "mon 09:00", text: "Run pnpm test" };
  addWorkRoutine({ ...access, request: "Run pnpm test" }, buildChecks);
  for (const text of ["Run pnpm lint", "Run pnpm test --watch", "Run `pnpm test`. Also run pnpm lint."]) {
    expect(() =>
      addWorkRoutine(
        { ...access, request: "When a chat finishes, run `pnpm test`." },
        { name: "Check tests", when: "on chat-finished", text },
      ),
    ).toThrow(/chat finishes/i);
  }
  expect(() =>
    changeWorkRoutine(
      { ...access, request: "Run `audit-fixture-rows` when a chat fails." },
      "shop/build-checks",
      "on chat-failed",
    ),
  ).toThrow(/chat fails/i);
  expect(loadUserConfig(configFile).config.projects[0]?.routines).toMatchObject([
    { when: "mon 09:00", text: buildChecks.text },
  ]);
  // PR #119 review: natural timing connectors must leave the named routine and its brief intact.
  for (const [request, when] of [
    ["Reschedule the Build checks routine for when a chat fails.", "on chat-failed"],
    ["Move the Build checks routine to when a chat finishes.", "on chat-finished"],
  ] as const) {
    changeWorkRoutine({ ...access, request }, "shop/build-checks", when);
    expect(loadUserConfig(configFile).config.projects[0]?.routines).toMatchObject([
      { when, text: buildChecks.text },
    ]);
  }
});

// PR #119 review: punctuation can distinguish two different routine titles.
it("keeps punctuation when matching the routine named in a request", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-routine-name-")), "config.toml");
  const routine = { when: "mon 09:00", text: "Run pnpm test", on: true };
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [
      {
        id: "shop",
        path: "/p/shop",
        starred: false,
        routines: [
          { ...routine, id: "row-audit", name: "check.rows" },
          { ...routine, id: "row-check", name: "check-rows" },
        ],
      },
    ],
  });
  const access = { configFile, owner: "shop", request: "Run `check-rows` when a chat fails." };
  expect(() => changeWorkRoutine(access, "shop/row-audit", "on chat-failed")).toThrow(/chat fails/i);
  expect(() => changeWorkRoutine(access, "shop/row-check", "on chat-failed")).not.toThrow();
});

// PR #119 review: resolve a timing connector without selecting a similarly named routine.
it("keeps literal suffixes in routine names and strips a separate timing connector", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-routine-name-")), "config.toml");
  const routine = { when: "mon 09:00", text: "Run pnpm test", on: true };
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [
      {
        id: "shop",
        path: "/p/shop",
        starred: false,
        routines: [
          { ...routine, id: "build-checks", name: "Build checks" },
          { ...routine, id: "build-checks-to", name: "Build checks to" },
        ],
      },
    ],
  });
  const access = { configFile, owner: "shop", request: "Move Build checks to when a chat finishes." };
  expect(() => changeWorkRoutine(access, "shop/build-checks-to", "on chat-finished")).toThrow();
  changeWorkRoutine(access, "shop/build-checks", "on chat-finished");
  changeWorkRoutine(
    { ...access, request: 'Move "Build checks to" to when a chat fails.' },
    "shop/build-checks-to",
    "on chat-failed",
  );
  expect(loadUserConfig(configFile).config.projects[0]?.routines?.map(({ when }) => when)).toEqual([
    "on chat-finished",
    "on chat-failed",
  ]);
});

// PR #119 review: an accepted offer was lost before the event trigger check.
it("matches an accepted offer to the requested chat event", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-event-approval-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [{ id: "shop", path: "/p/shop", starred: false }],
  });
  const access = { configFile, owner: "shop", request: "yes" };
  const work = { name: "Fixture check", when: "on chat-failed", text: "Inspect the fixture rows" };
  const acceptedOffer = () => "Should I inspect the fixture rows when a chat fails?";
  expect(() => addWorkRoutine(access, work)).toThrow(/chat fails/i);
  expect(() => addWorkRoutine({ ...access, acceptedOffer }, { ...work, when: "on chat-finished" })).toThrow(
    /chat finishes/i,
  );
  expect(() => addWorkRoutine({ ...access, acceptedOffer }, work)).not.toThrow();
  expect(loadUserConfig(configFile).config.projects[0]?.routines?.map((r) => r.when)).toEqual([
    "on chat-failed",
  ]);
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
  ["on January 8th", "2027-01-09 09:00", "2027-01-08 09:00"],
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

// PR #119 review: ordinary daily wording was rejected when an unrelated reminder used an unsupported interval.
it.each([
  ["Also remind me every day at 9am", "daily 09:00", "daily 21:00"],
  ["and every day at 9:30pm", "daily 21:30", "daily 09:30"],
  ["Also remind me daily 09:00", "daily 09:00", "daily 21:00"],
  ["and on weekdays at 9am", "weekdays 09:00", "daily 09:00"],
  // PR #119 review: natural hourly wording in a request with an unsupported interval.
  ["Also remind me every hour", "every 1h", "every 2h"],
  ["Also remind me hourly", "every 1h", "every 2h"],
  ["and every hour", "every 1h", "every 2h"],
])("keeps an independent recurring reminder (%s)", (clause, repeat, wrong) => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-mixed-reminders-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const request = `Remind me every three days to submit invoices, ${clause} to take medicine.`;
  const access = { configFile, owner: "chief", request };
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 3, 12));
  try {
    for (const when of [wrong, "2027-01-08 09:00"])
      expect(() => saveIonRoutine(access, { when, text: "Take medicine" })).toThrow(/requested time/);
    expect(() => saveIonRoutine(access, { when: repeat, text: "Submit invoices" })).toThrow(/every few days/);
    expect(saveIonRoutine(access, { when: repeat, text: "Take medicine" }).repeat).toBe(repeat);
    expect(loadUserConfig(configFile).config.routines?.entries).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

// PR #119: "daily" in the work being reminded about is separate from the reminder's cadence.
it("keeps a Friday reminder for a daily report as one occurrence", () => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-mixed-reminders-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const request =
    "Remind me every three days to submit invoices. Also remind me on Friday at 9am to review the daily sales report.";
  const access = { configFile, owner: "chief", request };
  const text = "Review the daily sales report";
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 3, 12));
  try {
    expect(() => saveIonRoutine(access, { when: "daily 09:00", text })).toThrow(/requested time/);
    expect(saveIonRoutine(access, { when: "2027-01-08 09:00", text }).repeat).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

// PR #119 review: the backup job's interval is part of the task, not the reminder timing.
it.each([
  ["on Friday", "every three days"],
  ["on Friday, at 9am,", "every three days"],
  ["on Friday", "every hour"],
])("keeps a one-time %s reminder about a job that runs %s", (timing, cadence) => {
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-mixed-reminders-")), "config.toml");
  saveUserConfig(configFile, DEFAULT_CONFIG);
  const text = `Check the backup job that runs ${cadence}`;
  const access = { configFile, owner: "chief", request: `Remind me ${timing} to ${text.toLowerCase()}.` };
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 3, 12));
  try {
    expect(() => saveIonRoutine(access, { when: "daily 09:00", text })).toThrow();
    expect(() => saveIonRoutine(access, { when: "every 1h", text })).toThrow();
    expect(saveIonRoutine(access, { when: "2027-01-08 09:00", text }).repeat).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
