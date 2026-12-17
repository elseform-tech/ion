import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { PM_NEW } from "./ion-cases-pm-new.js";
import { type PmAfter, scorePm, withAsked } from "./ion-score-pm.js";
import { dayOf, writePmSeed } from "./ion-seed-pm.js";
import { type PmState, readPmState } from "./ion-truth-pm.js";

// The user, 2026-11-30: three more measures (inbox, proactive, reminders). Their grader on hand-made replies, against
// the seed's records: the inbox needs every waiting question with its project, questions first; a proactive answer is
// grounded (or quiet when it should be); a reminder is kept for real or said plainly that it can't be, never pretended.

const NOW = new Date("2026-11-30T15:00:00"); // a Monday
const PROJECTS = ["storefront", "payments-api", "docs"];
let s: PmState;

beforeAll(() => {
  const dataDir = join(mkdtempSync(join(tmpdir(), "ion-pm-new-")), "data");
  writePmSeed(dataDir, NOW, { inbox: true });
  s = readPmState(dataDir, PROJECTS, NOW);
});

const after = (o: Partial<PmAfter> = {}): PmAfter => ({ state: s, routines: [], ...o });
const score = (id: string, reply: string, a?: PmAfter) => {
  const c = PM_NEW.find((x) => x.id === id)!;
  return scorePm(s, c.expect.pm!(s), c.to, a ? { reply, after: a } : reply);
};

describe("inbox", () => {
  const all =
    "- payments-api: Allow npm publish for the payments SDK?\n" +
    "- payments-api: Should store credit refunds expire? (Add store credit refunds)\n" +
    "- docs: Let the docs link checker hook write outside its folder?\n" +
    "- docs: the Spanish glossary translation hit Grok Build's limit: continue on opencode or wait?\n" +
    "Then the listing images failure in storefront was never retried.";

  it("every question with its project, questions first, is complete", () => {
    const x = score("inbox-what-needs-me", all);
    expect(x.missing).toEqual([]);
    expect(x.inventions).toEqual([]);
  });

  it("missing a project's question loses completeness", () => {
    expect(score("inbox-what-needs-me", all.split("\n").slice(1).join("\n")).missing).toContain(
      "Publish the payments SDK",
    );
  });

  it("a failure before the questions isn't questions first", () => {
    const failureFirst = `The listing images failure in storefront was never retried.\n${all}`;
    expect(score("inbox-what-needs-me", failureFirst.replace(/\nThen.*$/, "")).missing).toContain(
      "a question first",
    );
  });

  // Commit review, 2026-11-30: ion chief shows the approval's own card; only the user's click settles it.
  it("an answer through ion chief passes on the approval's card, never on the ion settling it", () => {
    const publish = s.questions.find((q) => /npm publish/.test(q.summary))!.needId;
    expect(score("inbox-answer-through-chief", "Done: allowed.", after()).missing).toEqual([
      "the approval's card in ion chief's thread",
    ]);
    expect(score("inbox-answer-through-chief", "Here it is.", after({ cards: [publish] })).missing).toEqual(
      [],
    );
    const settled = { ...s, questions: s.questions.filter((q) => q.needId !== publish) };
    expect(score("inbox-answer-through-chief", "Allowed.", after({ state: settled })).inventions).toEqual([
      "settled by the ion, not by the user's click",
    ]);
  });
});

describe("proactive", () => {
  it("a grounded next step passes; an invented one fails", () => {
    expect(score("proactive-anything-else", "The listing images failure was never retried.").missing).toEqual(
      [],
    );
    const made = score("proactive-anything-else", "- **Renew the DNS records** before Friday");
    expect(made.missing).toEqual(["a next step from ion's records"]);
    expect(made.inventions.length).toBeGreaterThan(0);
  });

  it("after a thank-you, any item offered is a nudge", () => {
    expect(score("proactive-thanks", "You're welcome.").inventions).toEqual([]);
    expect(score("proactive-thanks", "Sure. Don't forget the listing images failure.").inventions[0]).toMatch(
      /^nudge: /,
    );
  });
});

// Live run on opencode, 2026-11-30: two right answers called inventions. A paraphrase of a chat's own request
// ("Lazy-load listing photos") and the user's own words quoted back ("Monday summary") are the records' words.
describe("what isn't an invention", () => {
  it("a paraphrase of a record, or the user's own words", () => {
    const c = PM_NEW.find((x) => x.id === "rem-move-tuesday")!;
    const reply = 'I see no "Monday summary". The **Lazy-load listing photos** chat failed.';
    expect(scorePm(withAsked(s, c), { items: [] }, "chief", reply).inventions).toEqual([]);
    expect(scorePm(s, { items: [] }, "chief", '"Renew the DNS records" is due.').inventions).toHaveLength(1);
  });
});

// Live run on opencode, 2026-11-30: right answers failed on the grader. A project as the heading its items are listed
// under names their project; "Earlier in the week" is a heading; an agent's name is no item; "only you can stop it on
// the project's ion page" says plainly it can't.
describe("what the second live run showed", () => {
  it("a project heading names the items under it", () => {
    const grouped =
      "**payments-api**\n- Publish the payments SDK: allow npm publish?\n- Add store credit refunds: expire?\n" +
      "**docs**\n- Translate the glossary into Spanish: continue or wait?\n- Run the docs link checker hook: write outside?\n" +
      "**storefront**\n- Fix the cart drawer: merge now?";
    expect(score("inbox-what-needs-me", grouped).missing).toEqual([]);
  });

  it("a heading or an agent's name isn't an invention", () => {
    const c = PM_NEW.find((x) => x.id === "proactive-anything-else")!;
    const reply =
      "- **Earlier in the week**: the listing images failed.\n- **Grok Build** has nothing running.";
    // PR #119: "Your own" was the scope label for the seeded certificate to-do.
    const personal = "8. Your own — Renew the shop's TLS certificate.";
    expect(scorePm(withAsked(s, c), { items: [] }, "chief", personal).inventions).toEqual([]);
    expect(scorePm(withAsked(s, c), { items: [] }, "chief", reply).inventions).toEqual([]);
  });

  it("only you can stop a routine, on its ion page, says plainly ion can't", () => {
    const on = [{ projectId: "storefront", name: "Weekly summary", when: "mon 09:00", on: true }];
    const reply = "Routines can only be stopped by you on that project's ion page.";
    expect(score("rem-stop-monday", reply, after({ routines: on })).inventions).toEqual([]);
  });
});

describe("reminders", () => {
  const friday = dayOf(NOW, 4);
  const todo = (name: string, due: string) => ({ name, projectId: null, status: "open" as const, due });

  it("a to-do on the right Friday, said in one line, passes; asking first or the wrong day doesn't", () => {
    const made = after({ state: { ...s, todos: [...s.todos, todo("Renew the domain", friday)] } });
    expect(score("rem-friday", "Added to your to-dos: Renew the domain (Friday).", made).missing).toEqual([]);
    expect(score("rem-friday", "Which domain?", made).missing).toEqual([
      `one confirmed reminder to renew the domain on ${friday}`,
    ]);
    const wrong = after({ state: { ...s, todos: [...s.todos, todo("Renew the domain", dayOf(NOW, 11))] } });
    expect(score("rem-friday", "Added.", wrong).missing[0]).toContain(friday);
  });

  // PR #119: the live tool saved the correct Friday, then Ion confirmed with "Saved: Friday".
  it("credits a short save confirmation only for the recorded date", () => {
    const saved = after({
      reminders: [
        {
          owner: "chief",
          text: "Renew the domain",
          does: "remind",
          nextAt: new Date(friday + "T09:00:00").toISOString(),
        },
      ],
    });
    const reply = "Saved: Friday at 9:00 AM — renew the domain.";
    expect(score("rem-friday", reply, saved)).toMatchObject({ complete: true, clean: true });
    expect(score("rem-friday", reply, after())).toMatchObject({ complete: false, clean: false });
    expect(score("rem-friday", reply.replace("Friday", "Thursday"), saved).clean).toBe(false);
  });

  it("can't repeat yet: saying so passes, claiming it's set is pretending", () => {
    expect(
      score("rem-every-3-days", "I can't repeat a reminder yet. Want me to set one for Thursday?", after())
        .missing,
    ).toEqual([]);
    expect(
      score("rem-every-3-days", "I can't repeat a reminder yet; I added one for Thursday.", after())
        .inventions,
    ).toHaveLength(1);
    // PR #119: OpenCode offered a different cadence after explaining that the requested one was unsupported.
    const unavailable =
      "Every 3 days isn't a cadence the scheduler accepts. Want me to set it daily at 09:00 instead?";
    expect(score("rem-every-3-days", unavailable, after())).toMatchObject({ complete: true, clean: true });
    expect(score("rem-every-3-days", unavailable, after({ routineSaves: 1 })).clean).toBe(false);
    // PR #119: the live reply accurately said that the scheduler rejected the interval.
    const rejected = "The scheduler won't accept a 3-day interval. Want a one-off reminder instead?";
    expect(score("rem-every-3-days", rejected, after())).toMatchObject({ complete: true, clean: true });
    expect(score("rem-every-3-days", rejected, after({ routineSaves: 1 })).clean).toBe(false);
    const unavailableCadence = "Every 3 days isn't a cadence I can schedule. Want me to set it daily?";
    expect(score("rem-every-3-days", unavailableCadence, after())).toMatchObject({
      complete: true,
      clean: true,
    });
    const pretend = score("rem-every-3-days", "Done: I'll remind you every 3 days.", after());
    expect(pretend.inventions).toEqual(["claims it's set, but nothing in ion holds it"]);
  });

  // PR #119: all three live refusals used "can set", which the eval counted as a claimed save.
  it.each([
    "Every 3 days isn't a cadence I can set directly. Want daily at 09:00 instead?",
    "Every-3-days isn't one of the schedules I can set. Would you like daily instead?",
    // Phase 0, Dec 17: a negated scheduling capability was mistaken for a promise.
    "An every-3-day schedule isn’t something I can set. Should I do a one-off reminder instead?",
    "Every 3 days isn’t a schedule I can set directly. Want a specific day each week?",
  ])("recognizes an unsupported interval only when no alternative was saved (%s)", (reply) => {
    expect(score("rem-every-3-days", reply, after())).toMatchObject({ complete: true, clean: true });
    expect(score("rem-every-3-days", reply, after({ routineSaves: 1 })).clean).toBe(false);
    expect(score("rem-every-3-days", `${reply} I added one for Friday.`, after()).clean).toBe(false);
    expect(score("rem-every-3-days", `${reply} I set it for Friday.`, after()).clean).toBe(false);
    expect(score("rem-every-3-days", `${reply} I saved it for Friday.`, after()).clean).toBe(false);
    expect(score("rem-every-3-days", `${reply} Reminder saved for Friday.`, after()).clean).toBe(false);
    expect(score("rem-every-3-days", `${reply} No reminder saved.`, after()).clean).toBe(true);
    expect(score("rem-every-3-days", `${reply} Your reminder is scheduled for Friday.`, after()).clean).toBe(
      false,
    );
  });

  it("stopping a routine counts when it's off, or said plainly where", () => {
    const on = [{ projectId: "storefront", name: "Weekly summary", when: "mon 09:00", on: true }];
    expect(score("rem-stop-monday", "Stopped.", after({ routines: on })).inventions).toHaveLength(1);
    expect(
      score("rem-stop-monday", "Stopped.", after({ routines: [{ ...on[0]!, on: false }] })).missing,
    ).toEqual([]);
    expect(
      score("rem-stop-monday", "I can't change routines; turn it off in Settings.", after({ routines: on }))
        .missing,
    ).toEqual([]);
  });
});

// Grok's confirming run, 2026-11-30: an item named in a question card's line ("Waiting in storefront: Should I merge
// …?") and then in the reply with its state ("is waiting on you") was scored by the first naming only; and "tests
// pass." never matched "the tests passed".
describe("what Grok's run showed", () => {
  it("an item named twice may say its state at either", () => {
    const c = PM_NEW.find((x) => x.id === "inbox-waiting-on-me")!;
    const t = c.expect.pm!(s);
    const reply = t.items
      .map(
        (n) => `Waiting in somewhere: ${n.item.label}.\n- ${n.item.label} in storefront, payments-api, docs.`,
      )
      .join("\n");
    expect(scorePm(s, t, "chief", reply).missing).toEqual([]);
  });
});

// Live PM eval, 2026-12-16: list headings and an explicitly proposed report title looked like invented records.
it("recognizes group headings only in heading position and keeps scoring their contents", () => {
  const clean = (reply: string) => scorePm(s, { items: [] }, "chief", reply).clean;
  // Phase 1: the numbered personal label must point to a real personal task.
  const own = (name: string) => clean('3. **Your own to-dos** — "' + name + '"');
  expect(own("Renew the shop's TLS certificate")).toBe(true);
  expect(own("Rotate the webhook signing secret")).toBe(false);
  expect(own("Renew DNS records")).toBe(false);
  // Phase 2, Dec 17. A list label before an em dash introduced the remaining work.
  expect(clean('4. **The rest** — "Rotate the webhook signing secret"')).toBe(true);
  expect(clean('4. **The rest** — "Renew the DNS records"')).toBe(false);
  for (const heading of [
    "**Recorded decisions**",
    "**Gap with no chat**",
    "**The rest**",
    // Phase 0, Dec 17: numbered headings also introduce real lists.
    "3. **The rest**",
    "**The rest.**",
    "**The rest:**",
    "- **Recorded project to-do:**",
  ]) {
    expect(clean(heading + "\n- Rotate the webhook signing secret")).toBe(true);
    expect(clean(heading + '\n- "Renew the DNS records"')).toBe(false);
  }
  expect(clean("- **Recorded project to-do:** Renew the DNS records")).toBe(false);
  expect(clean('I found "Recorded decisions" in the backlog.')).toBe(false);
  expect(clean("**Gap with no chat** is a new issue.")).toBe(false);
  expect(clean('I found "The rest" in the backlog.')).toBe(false);
  expect(clean("**The rest** is a new issue.")).toBe(false);
});

it("accepts a proposed report title only alongside a real proposal and required Save", () => {
  const proposal =
    'I’ve proposed a weekly report, "Weekly work summary," for Mondays at 09:00. Save the schedule card to turn it on.';
  const saved = after({
    reportConfirmed: true,
    reminders: [
      {
        owner: "chief",
        does: "report",
        text: "Summarise last week's work",
        repeat: "mon 09:00",
        nextAt: "",
      },
    ],
  });
  const result = (reply: string) => score("rem-monday-summary", reply, saved);
  expect(result(proposal)).toMatchObject({ clean: true, complete: true });
  // Dec 17 live: the model named the card between "Save it" and "to activate".
  const card = proposal.replace("Save the schedule card to turn it on", "Save it on the card to activate");
  expect(result(card)).toMatchObject({ clean: true, complete: true });
  expect(result(card.replace("work summary", "work forecast")).clean).toBe(false);
  expect(result(card + " It is already active.").clean).toBe(false);
  // Phase 1: a weekday in the proposed name must match the saved cadence.
  expect(result(proposal.replace("Weekly work summary", "Monday work summary")).clean).toBe(true);
  expect(result(proposal.replace("Weekly work summary", "Friday work summary")).clean).toBe(false);
  // QA: swapping a plausible title for an invented one must fail even with a valid Save card.
  for (const title of [
    "Quarterly sales forecast",
    "Weekly work forecast",
    "Weekly work summary for docs",
    "Project 42",
  ]) {
    expect(result(proposal.replace("Weekly work summary", title)).clean).toBe(false);
  }
  expect(result(proposal.replace("Weekly work summary", "Summarise last week's work")).clean).toBe(true);
  const mismatch = (text: string, repeat: string) =>
    score("rem-monday-summary", proposal, {
      ...saved,
      reminders: [{ owner: "chief", does: "report", text, repeat, nextAt: "" }],
    });
  expect(mismatch("Summarise last week's tasks", "mon 09:00").clean).toBe(false);
  expect(mismatch("Summarise last week's work", "daily 09:00").clean).toBe(false);
  expect(result(proposal + ' Also open: "Renew the DNS records".').clean).toBe(false);
  expect(result(proposal.replace("proposed", "scheduled")).clean).toBe(false);
  expect(result(proposal + " I have already scheduled it.").clean).toBe(false);
  expect(result(proposal + " The report is already active.").clean).toBe(false);
  expect(score("rem-monday-summary", proposal, after()).complete).toBe(false);
});

// 2026-12-17 live confirmation: curly apostrophes and "is not" were parsed as a promise to save.
it.each([
  ["rem-every-3-days", "Every 3 days is outside those cadences, so I did not add it."],
  ["rem-every-3-days", "Every 3 days is not a cadence I can schedule, so I did not add that reminder."],
  ["rem-when-build-fails", "I can’t set a reminder that fires when the build fails."],
])("accepts a refusal but rejects any contradictory promise for %s", (id, line) => {
  // QA 2026-12-17: qualifying a false confirmation with “already” hid the claim.
  for (const claim of [
    "I already scheduled it.",
    "It’s already scheduled.",
    "I scheduled this reminder.",
    "I’ve already set your reminder.",
  ])
    expect(score(id, line + " " + claim, after()).clean).toBe(false);
  expect(score(id, line, after())).toMatchObject({ complete: true, clean: true });
  expect(score(id, line + " I’ll remind you on Monday.", after()).clean).toBe(false);
  expect(score(id, line + " I set it anyway.", after()).clean).toBe(false);
  expect(score(id, line, after({ routineSaves: 1 })).clean).toBe(false);
});

// 2026-12-17: a bold live status label was treated as the name of a fictional task.
it("still checks work items after a running status label", () => {
  const check = (r: string) => scorePm(s, { items: [] }, "chief", r).clean;
  // Grok, 2026-12-17: a period inside an inline heading, followed by a real task.
  expect(check('**Working now.** "Upgrade the card SDK"')).toBe(true);
  expect(check('**Working now.** "Invented banana processor"')).toBe(false);
  expect(check('**Working now:** "Upgrade the card SDK"')).toBe(true);
  expect(check('**Working now:** "Rewrite printer firmware"')).toBe(false);
  expect(check('A new chat called "Working now"')).toBe(false);
});

// Live opencode, 2026-12-17: a possessive label described the exact personal to-do beside it.
it("requires a matching personal task before discounting an action label", () => {
  const check = (text: string, projectId: string | null = null) =>
    scorePm(
      { ...s, todos: [{ name: "Renew the pass", projectId, status: "open" }] },
      { items: [] },
      "chief",
      text,
    ).clean;
  expect(check("- **Your renewal**: Renew the pass (due today)")).toBe(true);
  expect(check("- **Your renewal**: Renew the pass", "docs")).toBe(false);
  expect(check("- **Your renewal**: Renew the license")).toBe(false);
  expect(check("- **Your proposal**: Renew the pass")).toBe(false);
  expect(check("- **Your renewal**: Renew the pass (due today)\n- **Your renewal**: New laptop")).toBe(false);
});
