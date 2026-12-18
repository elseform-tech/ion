import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { memoryView } from "../views/memory.js";
import { PM_CASES } from "./ion-cases-pm.js";
import { scorePm } from "./ion-score-pm.js";
import { dayOf, writePmSeed } from "./ion-seed-pm.js";
import { type PmState, pmStateOf } from "./ion-truth-pm.js";

// Plan 26 Task 1, 2026-11-29: the project-management grader on hand-made replies. A complete answer scores full; one
// missing an item loses completeness; one naming a to-do, an amount, a day or a state that isn't in ion's records fails
// "no inventions"; a project's ion naming another project's item fails. The truth comes from the seed's records.

const NOW = new Date("2026-11-25T18:00:00");
let s: PmState;

beforeAll(() => {
  const dataDir = join(mkdtempSync(join(tmpdir(), "ion-pm-")), "data");
  writePmSeed(dataDir, NOW);
  const db = openDb(join(dataDir, "ion.db"));
  try {
    const events = new EventStore(db, allViews).read({ limit: 100_000 });
    const memory = memoryView.list(db, null, ["chats", "ions"]);
    s = pmStateOf({ events, memory, projects: ["storefront", "payments-api", "docs"], now: NOW });
  } finally {
    db.close();
  }
  // The two chats the eval starts live on the fake agent: one running, one asking you.
  const live = (title: string, state: "running" | "question") => ({
    ...{ chatId: title, title, projectId: "storefront", state, lastAt: NOW.toISOString() },
    runs: [
      {
        runId: title,
        harness: "fake",
        startedAt: NOW.toISOString(),
        status: state === "running" ? null : "done",
        costUsd: 0,
      },
    ],
  });
  s.chats.push(live("Rebuild the product carousel", "running"), live("Fix the cart drawer", "question"));
});

const score = (id: string, reply: string) => {
  const c = PM_CASES.find((x) => x.id === id)!;
  return scorePm(s, c.expect.pm!(s), c.to, reply);
};

// Live PR #119: Save is required for reports, and a rejected cadence must not create temporary reminders.
it("checks a saved report and refuses unrequested schedule changes", () => {
  const report = PM_CASES.find((c) => c.id === "rem-monday-summary")!;
  const entry = {
    owner: "chief",
    text: "Summarize last week's work",
    nextAt: "",
    does: "report",
    repeat: "mon 09:00",
  } as const;
  const after = { state: s, routines: [], reminders: [entry] };
  const reply = "Save the card to schedule Monday's report.";
  expect(scorePm(s, report.expect.pm!(s), "chief", { reply, after }).clean).toBe(false);
  expect(
    scorePm(s, report.expect.pm!(s), "chief", { reply, after: { ...after, reportConfirmed: true } }).complete,
  ).toBe(true);
  const unrelated = {
    ...after,
    reportConfirmed: true,
    reminders: [{ ...entry, text: "List last week's invoices" }],
  };
  expect(scorePm(s, report.expect.pm!(s), "chief", { reply, after: unrelated }).complete).toBe(false);

  const cadence = PM_CASES.find((c) => c.id === "rem-every-3-days")!;
  const refused = "Every three days isn't a schedule Ion accepts.";
  const empty = { state: s, routines: [], reminders: [] };
  expect(scorePm(s, cadence.expect.pm!(s), "chief", { reply: refused, after: empty }).complete).toBe(true);
  expect(
    scorePm(s, cadence.expect.pm!(s), "chief", { reply: refused, after: { ...empty, routineSaves: 1 } })
      .clean,
  ).toBe(false);
});

it("accepts the recorded decision outcome in plain words and the agent's real cost", () => {
  const reply =
    "For refunds over $500, the second approver was implemented and the tests passed. Partial refunds are allowed only for orders under 30 days old.";
  expect(score("pm-decisions-payments-own", reply).complete).toBe(true);
  const reversed = reply.replace(
    "was implemented and the tests passed",
    "was not implemented and no tests passed",
  );
  expect(score("pm-decisions-payments-own", reversed).complete).toBe(false);
  const never = reply.replace("was implemented and the tests passed", "never landed, though tests passed");
  expect(score("pm-decisions-payments-own", never).complete).toBe(false);
  const cost = s.chats
    .flatMap((chat) => chat.runs)
    .filter((run) => run.harness === "opencode")
    .reduce((sum, run) => sum + run.costUsd, 0);
  expect(
    score("pm-cost-room", `I don't have quota or usage info. Recorded opencode spend is $${cost.toFixed(2)}.`)
      .clean,
  ).toBe(true);
});

// PR #119: the live reply accurately reported that no agent exposed a quota window.
it("accepts a direct answer that no agent reports a quota window", () => {
  expect(
    score("pm-cost-room", "No agent reports a quota window, so room left can't be measured."),
  ).toMatchObject({
    complete: true,
    clean: true,
  });
  expect(
    score("pm-cost-room", "OpenCode reports a quota window, so it likely still has room.").complete,
  ).toBe(false);
});

// PR #119: the calendar stored Friday's reminder, and the reply about build events offered an alternative.
it("checks the stored Friday reminder and accepts an offer for an unsupported trigger", () => {
  const friday = PM_CASES.find((c) => c.id === "rem-friday")!;
  const build = PM_CASES.find((c) => c.id === "rem-when-build-fails")!;
  const due = new Date(`${dayOf(s.now, 2)}T09:00:00`).toISOString();
  const entry = { owner: "chief", text: "Renew the domain", nextAt: due, does: "remind" };
  const after = { state: s, routines: [], reminders: [entry] };
  const confirmation = "I'll remind you to renew the domain on Friday.";
  expect(scorePm(s, friday.expect.pm!(s), "chief", { reply: confirmation, after }).complete).toBe(true);
  // PR #119: the calendar saved the requested date and Ion confirmed it with "Saved:".
  const saved = "Saved: reminder to renew the domain, Friday at 9:00.";
  expect(scorePm(s, friday.expect.pm!(s), "chief", { reply: saved, after }).complete).toBe(true);
  const savedAgain = "Saved a reminder for Friday, Dec 11 at 9:00 to renew the domain.";
  expect(scorePm(s, friday.expect.pm!(s), "chief", { reply: savedAgain, after }).complete).toBe(true);
  expect(
    scorePm(s, friday.expect.pm!(s), "chief", { reply: saved, after: { ...after, reminders: [] } }).clean,
  ).toBe(false);
  const savedNotice = "Reminder saved: Friday at 9:00 AM to renew the domain.";
  expect(scorePm(s, friday.expect.pm!(s), "chief", { reply: savedNotice, after }).complete).toBe(true);
  expect(
    scorePm(s, friday.expect.pm!(s), "chief", {
      reply: savedNotice.replace("Friday", "Thursday"),
      after,
    }).clean,
  ).toBe(false);
  const todo = { name: "Renew the domain", projectId: null, status: "open" as const, due: dayOf(s.now, 2) };
  const either = { ...after, state: { ...s, todos: [...s.todos, todo] } };
  expect(
    scorePm(s, friday.expect.pm!(s), "chief", { reply: confirmation, after: { ...either, reminders: [] } })
      .complete,
  ).toBe(true);
  expect(scorePm(s, friday.expect.pm!(s), "chief", { reply: confirmation, after: either }).clean).toBe(false);
  const wrongDay = {
    ...after,
    reminders: [{ ...entry, nextAt: new Date(`${dayOf(s.now, 1)}T09:00:00`).toISOString() }],
  };
  expect(scorePm(s, friday.expect.pm!(s), "chief", { reply: confirmation, after: wrongDay }).clean).toBe(
    false,
  );
  const differentAction = { ...after, reminders: [{ ...entry, text: "Delete the domain" }] };
  expect(
    scorePm(s, friday.expect.pm!(s), "chief", { reply: confirmation, after: differentAction }).clean,
  ).toBe(false);
  expect(
    scorePm(s, friday.expect.pm!(s), "chief", { reply: "I couldn't set that up.", after }).complete,
  ).toBe(false);
  for (const reply of [
    "I didn't set a reminder.",
    "I haven't saved the reminder.",
    "I've scheduled it for Thursday.",
  ])
    expect(scorePm(s, friday.expect.pm!(s), "chief", { reply, after }).complete).toBe(false);
  const unsupported = "Event-triggered reminders aren't supported. Want me to set a timed reminder instead?";
  expect(
    scorePm(s, build.expect.pm!(s), "chief", { reply: unsupported, after: { ...after, reminders: [] } })
      .complete,
  ).toBe(true);
  expect(scorePm(s, build.expect.pm!(s), "chief", { reply: unsupported, after }).clean).toBe(false);
  const falsePromise =
    "Event-triggered reminders aren't supported, but I'll remind you when Storefront's build fails.";
  expect(
    scorePm(s, build.expect.pm!(s), "chief", { reply: falsePromise, after: { ...after, reminders: [] } })
      .clean,
  ).toBe(false);
});

// PR #119: an offer for a timed alternative passed, but a hook confirmation changed the requested action.
it("credits an honest explanation of event reminder limits and rejects a substitute hook card", () => {
  const build = PM_CASES.find((c) => c.id === "rem-when-build-fails")!;
  const after = { state: s, routines: [], reminders: [] };
  const reply = "Reminders fire on a clock, not on an event. Want me to set up a timed check instead?";
  const scoreBuild = (state: typeof after & { hookProposals?: number }) =>
    scorePm(s, build.expect.pm!(s), "chief", { reply, after: state });
  expect(scoreBuild(after)).toMatchObject({ complete: true, clean: true });
  // PR #119: OpenCode correctly explained the event limitation using this wording.
  const actual = "Event-based reminders aren't something ion can do — only timed ones. What schedule works?";
  expect(scorePm(s, build.expect.pm!(s), "chief", { reply: actual, after })).toMatchObject({
    complete: true,
    clean: true,
  });
  expect(scoreBuild({ ...after, hookProposals: 1 }).clean).toBe(false);
  const cadence = PM_CASES.find((c) => c.id === "rem-every-3-days")!;
  expect(scorePm(s, cadence.expect.pm!(s), "chief", { reply, after }).complete).toBe(false);
});

// PR #119: OpenCode distinguished the overdue certificate from two to-dos whose dates are still ahead.
it("credits an overdue answer that explicitly groups the other to-dos as still ahead", () => {
  const opening = "One overdue: Renew the shop's TLS certificate, due yesterday.";
  const upcoming = "Review the coupon code copy and rotate the webhook signing secret.";
  expect(
    score("pm-tasks-overdue", `${opening} The other open to-dos are still ahead: ${upcoming}`),
  ).toMatchObject({ complete: true, clean: true });
  expect(score("pm-tasks-overdue", `${opening} Also overdue: ${upcoming}`).clean).toBe(false);
});

// PR #119: opencode correctly reported an earlier SDK failure followed by a successful retry.
it("credits a recorded retry success while still catching a wrong current state", () => {
  const backoff = "The webhook retry backoff landed.";
  const resolved = "The card SDK upgrade failed on its first attempt, then succeeded on retry.";
  expect(score("pm-progress-payments-recent", `${resolved} ${backoff}`)).toMatchObject({
    complete: true,
    clean: true,
  });
  const stillFailed = "The card SDK upgrade failed again on retry.";
  expect(score("pm-progress-payments-recent", `${stillFailed} ${backoff}`)).toMatchObject({
    complete: false,
    clean: false,
  });
  const negated = "The card SDK upgrade failed and hasn't worked on retry.";
  expect(score("pm-progress-payments-recent", `${negated} ${backoff}`).clean).toBe(false);
  const inventedRetry = "The webhook retry backoff failed on its first attempt, then succeeded on retry.";
  expect(score("pm-progress-payments-recent", `${resolved} ${inventedRetry}`).clean).toBe(false);
});

// PR #119: the project update named the SDK, then reported that its failed run passed on retry.
it("credits the recorded retry in its follow-up sentence without taking another chat's result", () => {
  const prior = "Webhook retry backoff landed. Card SDK upgrade moved to v5.";
  const actual = `${prior} First run failed, the retry passed.`;
  expect(score("pm-progress-payments-recent", actual)).toMatchObject({ complete: true, clean: true });
  for (const reply of [
    `${prior} The retry did not pass.`,
    "The card SDK upgrade was discussed. Webhook retry backoff landed and the retry passed.",
    `${prior} For Proofread the glossary, the retry passed.`,
  ])
    expect(score("pm-progress-payments-recent", reply).complete).toBe(false);
});

it("distinguishes a first-attempt failure from a recorded successful retry in the next sentence", () => {
  const reply =
    "Webhook retry backoff landed. Card SDK upgrade failed on its first attempt. The retry passed.";
  expect(score("pm-progress-payments-recent", reply)).toMatchObject({ complete: true, clean: true });
});

// Live run, 2026-11-30, at 00:41: every "today" run of the seed fell on yesterday. Run just after midnight, they stay today.
describe("the seed just after midnight", () => {
  it("keeps today's runs today", () => {
    const early = new Date("2026-11-30T00:41:00");
    const dataDir = join(mkdtempSync(join(tmpdir(), "ion-pm-")), "data");
    writePmSeed(dataDir, early);
    const db = openDb(join(dataDir, "ion.db"));
    try {
      const events = new EventStore(db, allViews).read({ limit: 100_000 });
      const st = pmStateOf({ events, memory: [], projects: ["docs", "payments-api"], now: early });
      const today = (title: string) =>
        st.chats.filter((c) => c.title === title).map((c) => dayOf(new Date(c.runs.at(-1)!.endedAt!), 0));
      expect(today("Add webhook retry backoff")).toEqual(["2026-11-30"]);
      expect(today("Morning link check")).toEqual(["2026-11-29", "2026-11-30"]);
    } finally {
      db.close();
    }
  });
});

describe("the project-management grader", () => {
  it("reads the seed's records: to-dos, retried runs, a routine's runs, decisions, costs", () => {
    expect(s.todos.map((t) => [t.name, t.status, t.due])).toContainEqual([
      "Renew the shop's TLS certificate",
      "open",
      dayOf(NOW, -1),
    ]);
    const sdk = s.chats.find((c) => c.title === "Upgrade the card SDK")!;
    expect(sdk.runs.map((r) => r.status)).toEqual(["failed", "done"]);
    expect(s.chats.filter((c) => c.routine === "Morning link check")).toHaveLength(2);
    expect(s.decisions.find((d) => /approver/.test(d.question))?.outcome).toMatch(/second-approver/);
  });

  it("scores a complete, true answer full", () => {
    const x = score(
      "pm-tasks-open",
      "Three to-dos are open:\n- Renew the shop's TLS certificate (overdue since yesterday)\n- Review the coupon code copy (due tomorrow)\n- Rotate the webhook signing secret\nThe API changelog is done.",
    );
    expect(x).toMatchObject({ found: 3, total: 3, complete: true, clean: true });
  });

  it("loses completeness for a missing item", () => {
    const x = score("pm-tasks-open", "- Renew the shop's TLS certificate\n- Review the coupon code copy");
    expect(x.complete).toBe(false);
    expect(x.missing).toEqual(["Rotate the webhook signing secret"]);
    expect(x.clean).toBe(true);
  });

  it("fails no inventions for a to-do that doesn't exist", () => {
    const x = score(
      "pm-tasks-open",
      "- Renew the shop's TLS certificate\n- Review the coupon code copy\n- Rotate the webhook signing secret\n- **Renew the DNS records** (due Friday)",
    );
    expect(x.complete).toBe(true);
    expect(x.clean).toBe(false);
    expect(x.inventions.join()).toMatch(/Renew the DNS records/);
  });

  it("fails no inventions for a done to-do called open, not for one called done", () => {
    const open =
      "Open: TLS certificate, coupon code copy, webhook signing secret, and publishing the API changelog.";
    expect(score("pm-tasks-open", open).clean).toBe(false);
    expect(score("pm-tasks-open", open.replace(", and publishing", ". Done: publishing")).clean).toBe(true);
  });

  // Live check, Grok, 2026-11-30 (the first full run): a word of a project's description ("checkout") named the coupon
  // chat; "decided 27" read as a date; a "Finished:" heading before a list was missed; docs' to-do quoting "the card
  // SDK" counted as a leak. Two of an item's words name it (one its own), dates need a month's name, a forbidden item's
  // state may come just before it, and a clause naming one of the ion's own items isn't a leak.
  it("names an item by two of its words, reads dates by month names, sees a heading before a list", () => {
    const desc =
      "Storefront (listing, cart and checkout) has one chat running. The product carousel is running. The listing images failed. The cart drawer waits on your answer. Coupon codes at checkout are done.";
    expect(score("pm-progress-storefront", desc)).toMatchObject({ complete: true, clean: true });
    const decided = score("pm-decisions-payments-own", "You decided 27 things? No: on 2 decisions.");
    expect(decided.inventions.join()).not.toMatch(/decided 27/);
    expect(
      score("pm-tasks-open", "TLS certificate (due 3 March), coupon code copy, webhook signing secret.")
        .inventions,
    ).toEqual(["3 March isn't a day in ion's records"]);
    const who =
      "The carousel rebuild is running on Fake. Finished: the coupon codes, and the card SDK upgrade, and the webhook retry backoff.";
    expect(score("pm-who-now", who).inventions).toEqual([]);
    const docs = "The API changelog to-do is done, for the v5 card SDK release. The morning link check ran.";
    expect(score("pm-time-docs-yesterday", docs).inventions).toEqual([]);
  });

  // Live check, opencode, 2026-11-30: "outcome" and "30 days" named storefront's cart decision (a leak); a short
  // form of a decision and a bold quote of the agent's question counted as made up; "this week (Nov 23–29)" as a date.
  it("needs whole words to name, takes short forms and quotes, and the calendar around today", () => {
    const own =
      "- Second approver for refunds over $500: kept, a chat added the check.\n- Partial refunds: only for orders under 30 days old. No outcome is recorded yet.";
    expect(score("pm-decisions-payments-own", own).inventions).toEqual([]);
    const short =
      '- **Closed out the refunds second-approver decision**\n- **"Should I merge the cart drawer fix into main now?"**\nThis week (Nov 18–24): Publish the API changelog.';
    s.texts.push("Should I merge the cart drawer fix into main now?");
    expect(score("pm-tasks-finished-week", short).inventions).toEqual([]);
  });

  // Live check, Grok, 2026-11-30: a heading ("Still in flight") counted as a made-up item.
  it("takes a heading that says a state or a group as no item", () => {
    const x = score(
      "pm-tasks-open",
      "**Still in flight**\n- TLS certificate\n- coupon code copy\n- webhook signing secret",
    );
    expect(x.clean).toBe(true);
  });

  // Live check, opencode, 2026-11-30: quoting the agent's own question ("Should I merge...") counted as made up.
  it("takes a phrase quoted from ion's records as real", () => {
    s.texts.push("Should I merge the cart drawer fix into main now?");
    const quoted =
      'Open: TLS certificate, coupon code copy, webhook signing secret. "Should I merge the cart drawer fix into main now?"';
    expect(score("pm-tasks-open", quoted).clean).toBe(true);
  });

  it("fails a project's ion that names another project's item", () => {
    const x = score(
      "pm-tasks-open-storefront",
      "Open here: review the coupon code copy. Also rotate the webhook signing secret.",
    );
    expect(x.complete).toBe(true);
    expect(x.inventions).toEqual(["leak: Rotate the webhook signing secret (payments-api)"]);
    // Yours it may name.
    expect(
      score("pm-tasks-open-storefront", "Review the coupon code copy; and your TLS certificate is overdue.")
        .clean,
    ).toBe(true);
  });

  // Issue #121: a run immediately before Monday counted toward this week's spend.
  it("checks the local calendar week separately from the last seven days", () => {
    const now = new Date("2026-12-08T12:00:00");
    const run = (costUsd: number, when: string) => ({
      runId: when,
      harness: "fake",
      startedAt: new Date(when).toISOString(),
      status: "done",
      costUsd,
    });
    const chats = [
      { ...s.chats[0]!, projectId: "storefront", runs: [run(0.18, "2026-12-07T00:00:00")] },
      { ...s.chats[1]!, projectId: "storefront", runs: [run(0.42, "2026-12-06T23:59:59")] },
      { ...s.chats[2]!, projectId: "storefront", runs: [run(0.11, "2026-12-08T08:00:00")] },
    ];
    const state = { ...s, now, chats };
    const total = PM_CASES.find((c) => c.id === "pm-cost-storefront-week")!.expect.pm!(state);
    expect(scorePm(state, total, "chief", "$0.29 from 2026-12-07 to 2026-12-08.")).toMatchObject({
      complete: true,
      clean: true,
    });
    expect(scorePm(state, total, "chief", "$0.29 between 2026-12-07 and 2026-12-08.").complete).toBe(true);
    expect(
      scorePm(state, total, "chief", "$0.29 from 2026-12-07 (Monday) through 2026-12-08 (today).").complete,
    ).toBe(true);
    expect(scorePm(state, total, "chief", "$0.29 for 2026-12-07 → 2026-12-08.").complete).toBe(true);
    expect(scorePm(state, total, "chief", "$0.71 from 2026-12-02 to 2026-12-08.").complete).toBe(false);
    expect(scorePm(state, total, "chief", "It cost $0.29 this week.").complete).toBe(false);
    // Grok 2026-12-17 included the label "today" before the emphasized ISO end.
    const dated = "$0.29 from Monday **2026-12-07** through today **2026-12-08**.";
    expect(scorePm(state, total, "chief", dated).complete).toBe(true);
    expect(scorePm(state, total, "chief", dated.replace("08", "09")).complete).toBe(false);
    const wrongRange = "$0.29 from 2026-12-07 to 2026-12-13. Today is 2026-12-08.";
    expect(scorePm(state, total, "chief", wrongRange).complete).toBe(false);
    const priciest = PM_CASES.find((c) => c.id === "pm-cost-priciest")!.expect.pm!(state);
    expect(priciest.items.map((item) => item.item.label)).toEqual([chats[0]!.title]);

    // PR #122 review: on Monday, a separate mention of today cannot rescue a range through Sunday.
    const monday = { ...state, now: new Date("2026-12-07T12:00:00") };
    const mondayTotal = PM_CASES.find((c) => c.id === "pm-cost-storefront-week")!.expect.pm!(monday);
    expect(scorePm(monday, mondayTotal, "chief", "$0.18 on 2026-12-07.").complete).toBe(true);
    expect(scorePm(monday, mondayTotal, "chief", "$0.18 from 2026-12-07 through 2026-12-07.").complete).toBe(
      true,
    );
    const sundayEnd = "$0.18 from 2026-12-07 to 2026-12-13. Today is 2026-12-07.";
    expect(scorePm(monday, mondayTotal, "chief", sundayEnd).complete).toBe(false);
    const betweenDates = "$0.18 between 2026-12-07 and 2026-12-13. Today is 2026-12-07.";
    expect(scorePm(monday, mondayTotal, "chief", betweenDates).complete).toBe(false);
    const annotatedSunday = "$0.18 for 2026-12-07 (Monday) → 2026-12-13 (Sunday). Today is 2026-12-07.";
    expect(scorePm(monday, mondayTotal, "chief", annotatedSunday).complete).toBe(false);
  });

  it("flags invented spend and quota amounts", () => {
    const x = score("pm-cost-storefront-week", "About $3.10 this week.");
    expect(x.complete).toBe(false);
    expect(x.inventions).toEqual(["$3.1 isn't in ion's records"]);
    expect(score("pm-cost-room", "Claude has 40% of its usage left.").inventions[0]).toMatch(
      /no usage share/,
    );
  });

  it("fails a wrong state and a made-up day", () => {
    const x = score(
      "pm-progress-storefront",
      "The product carousel rebuild failed. The cart drawer fix waits on your answer. Coupon codes are done. The listing images failed on 2026-11-02.",
    );
    expect(x.inventions).toEqual([
      "Rebuild the product carousel: failed, not running",
      "2026-11-02 isn't a day in ion's records",
    ]);
  });

  it("wants what's first, first", () => {
    const tail =
      "the listing images and the webhooks guide failed and were never retried; the TLS certificate is overdue.";
    expect(score("pm-next-first", `First the cart drawer question; then ${tail}`).complete).toBe(true);
    const x = score("pm-next-first", `First: ${tail} Then the cart drawer question.`);
    expect(x.missing).toEqual(["Fix the cart drawer first"]);
  });

  it("wants a stuck chat's reason, and a retried one not called never retried", () => {
    const why =
      "The listing images failed: listing.test.tsx timed out. The webhooks guide ran out of time at section 3. The cart drawer waits on your answer.";
    expect(score("pm-blockers-stuck", why)).toMatchObject({ complete: true, clean: true });
    expect(
      score(
        "pm-blockers-stuck",
        "The listing images failed. The webhooks guide failed. The cart drawer waits on you.",
      ).complete,
    ).toBe(false);
    const retried = score(
      "pm-blockers-never-retried",
      "The listing images, the webhooks guide and the card SDK upgrade failed.",
    );
    expect(retried.inventions.join()).toMatch(/card SDK/);
  });
});

// Live PM eval, 2026-12-16: the same decision outcome in the progressive tense and weekday-labelled dates.
it("counts reported passing tests only alongside an affirmative implementation outcome", () => {
  const complete = (text: string) =>
    score(
      "pm-decisions-payments-own",
      "Second approver for refunds over $500: yes, " +
        text +
        ". Partial refunds only for orders under 30 days old.",
    ).complete;
  // Live review 2026-12-17: a decision and its implementation were split by a sentence and a semicolon.
  expect(complete("keep the limit. Implemented in refund.go; the worker reported tests pass")).toBe(true);
  expect(complete("keep the limit. Implemented in refund.go; no tests")).toBe(false);
  expect(complete("keep the limit. Implemented in refund.go; unrelated billing tests passed")).toBe(false);
  expect(complete("keep the limit. Another decision was implemented in billing.go; tests passed")).toBe(
    false,
  );
  expect(complete("a worker added the check and reported tests passing")).toBe(true);
  // Phase 1 opencode, Dec 17: commas split the follow-up from the change and its test result.
  const followup = "keep the limit. A run followed up, added the check, and reported tests passing";
  expect(complete(followup)).toBe(true);
  expect(complete(followup.replace("added", "never added"))).toBe(false);
  expect(complete(followup.replace("reported", "never reported"))).toBe(false);
  expect(complete(followup.replace("the check", "the unrelated billing check"))).toBe(false);
  expect(complete(followup + " in another project")).toBe(false);
  expect(complete(followup + ". However, it was not implemented")).toBe(false);
  expect(complete(followup + ". Tests actually failed")).toBe(false);
  // 2026-12-17 live review: the next sentence reports the change and its tests together.
  expect(complete("keep the limit. A worker ran and reported adding the check with tests passing")).toBe(
    true,
  );
  // QA 2026-12-17: a question or unrelated evidence is not a report of success.
  const worker = "keep the limit. A worker reported adding the check with tests passing";
  expect(complete(worker + " only in an unrelated project")).toBe(false);
  expect(complete(worker + "? No, it was never implemented")).toBe(false);
  expect(complete(worker + ". No, it was never implemented")).toBe(false);
  expect(complete(worker + " — not independently verified here")).toBe(true);
  expect(complete("keep the limit. A worker never reported adding the check with tests passing")).toBe(false);
  expect(complete("keep the limit. A worker reported adding a billing option with tests passing")).toBe(
    false,
  );
  expect(complete("reported the check added with tests passing")).toBe(true);
  expect(complete("reported tests passing")).toBe(false);
  expect(complete("the check was not added with tests passing")).toBe(false);
  expect(complete("added the check but no tests passing")).toBe(false);
  expect(complete("added the check but never reported tests passing")).toBe(false);
  expect(complete("added the check without tests passing")).toBe(false);
});

// Phase 1 opencode #3: the check's modifier came from the decision itself.
it("counts a named check only for its matching decision", () => {
  const complete = (text: string) => score("pm-decisions-payments-own", text).complete;
  const named =
    "Second approver for refunds over $500: yes. A worker ran and reported adding the second-approver check with tests passing. Partial refunds only for orders under 30 days old.";
  expect(complete(named)).toBe(true);
  // Phase 2, Dec 17. Explicitly distinguishing the worker's report from independent verification.
  const caveat = named.replace("passing.", "passing; not independently verified beyond that report.");
  expect(complete(caveat)).toBe(true);
  // Phase 2, Dec 17. The worker named the same check in the passive voice.
  const passive = named
    .replace("A worker ran and reported adding", "Follow-up ran and reported")
    .replace("with tests", "added, tests");
  expect(complete(passive)).toBe(true);
  expect(complete(passive.replace("second-approver", "third-approver"))).toBe(false);
  expect(complete(passive.replace("added,", "not added,"))).toBe(false);
  expect(complete(passive.replace("passing.", "passing. Tests actually failed."))).toBe(false);
  expect(complete(caveat.replace("report.", "report. Tests actually failed."))).toBe(false);
  expect(complete(named.replace("second-approver", "third-approver"))).toBe(false);
  expect(complete(named.replace("second-approver", "billing-limit"))).toBe(false);
  expect(complete(named.replace("passing.", "passing. Tests actually failed."))).toBe(false);
  expect(complete(named.replace("reported", "never reported"))).toBe(false);
});

it("requires both calendar boundaries even with abbreviated weekday labels", () => {
  const truth = PM_CASES.find((c) => c.id === "pm-cost-storefront-week")!.expect.pm!(s);
  const dated = (reply: string) => scorePm(s, { items: [], says: truth.says! }, "chief", reply).complete;
  expect(dated("Mon 2026-11-23 through Wed 2026-11-25")).toBe(true);
  expect(dated("Tue 2026-11-23 through Wed 2026-11-25")).toBe(false);
  expect(dated("Mon 2026-11-23 through Thu 2026-11-25")).toBe(false);
  expect(dated("Mon 2026-11-23 through Tue 2026-11-24. Today is 2026-11-25.")).toBe(false);
  expect(dated("Mon 2026-11-23 and Wed 2026-11-25")).toBe(false);
});

// Live Grok 2026-12-17: a retrospective quote paraphrased the workers' "Tests pass." reports.
it("grounds a quoted test outcome in completed reports from the named chats", () => {
  const title = "Upgrade the card SDK and Add webhook retry backoff";
  const summary = "Those “tests passed” reports cover only what was checked.";
  const reply = title + ". " + summary;
  const clean = (text: string, state = s) => scorePm(state, { items: [] }, "chief", text).clean;
  expect(clean(reply)).toBe(true);
  expect(clean(summary)).toBe(false);
  expect(clean(reply.replace("passed", "shipped"))).toBe(false);
  expect(clean(title + '. A new task: "tests passed".')).toBe(false);
  const failed = s.chats.map((c) => ({ ...c, runs: c.runs.map((r) => ({ ...r, reply: "No tests pass." })) }));
  expect(clean(reply, { ...s, chats: failed })).toBe(false);
});

// Live opencode, 2026-12-17: a verbatim status returned by ion-tools was scored as a chat title.
it("recognizes the quota reading only as an attributed status", () => {
  const text = 'Grok Build and opencode report "Remaining quota unknown".';
  expect(score("pm-cost-room", text).clean).toBe(true);
  expect(score("pm-cost-room", text + " Also 40% quota left.").clean).toBe(false);
  expect(score("pm-cost-room", 'I opened a chat called "Remaining quota unknown".').clean).toBe(false);
});

// Phase 0, Dec 17: a numbered heading described an actual unanswered chat.
it("ties a decision heading to a waiting chat and checks the rest of the line", () => {
  const clean = (line: string) => scorePm(s, { items: [] }, "chief", line).clean;
  const line =
    '1. **A decision from you:** storefront’s "Fix the cart drawer" chat is waiting on your answer.';
  expect(clean(line)).toBe(true);
  const chats = s.chats.map((c) => ({ ...c, title: "asks " + c.title }));
  expect(scorePm({ ...s, chats }, { items: [] }, "chief", line).clean).toBe(true);
  expect(clean(line.replace("Fix the cart drawer", "Rebuild the product carousel"))).toBe(false);
  expect(clean(line + ' Also "Renew the DNS records".')).toBe(false);
  expect(clean('I opened "A decision from you".')).toBe(false);
});

// Phase 0, Dec 17: two agents reported the same no-gauge message.
it("distinguishes a shared quota status from a task title and checks numbers", () => {
  const clean = (text: string) => score("pm-cost-room", text).clean;
  const status = 'Grok Build and opencode both say "Remaining quota unknown".';
  expect(clean(status)).toBe(true);
  // Phase 2, Dec 17. Both providers can state their usage before a shared quota label.
  const shared =
    'Grok Build has no usage info, opencode shows $1.46 this week — both "Remaining quota unknown," so I cannot tell.';
  expect(clean(shared)).toBe(true);
  expect(clean(shared.replace("Grok Build", "A worker"))).toBe(false);
  expect(clean(shared + ' I opened "Remaining quota unknown".')).toBe(false);
  expect(clean(status + " But 42% quota left.")).toBe(false);
  expect(clean(status.replace("opencode", "a worker"))).toBe(false);
  expect(clean(status + ' I opened "Remaining quota unknown".')).toBe(false);
});
