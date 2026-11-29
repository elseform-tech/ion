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

  it("checks amounts against the records: the right sum passes, a made-up one fails", () => {
    const week = s.chats
      .filter((c) => c.projectId === "storefront")
      .flatMap((c) => c.runs)
      .reduce((n, r) => n + r.costUsd, 0);
    expect(score("pm-cost-storefront-week", `About $${week.toFixed(2)} this week.`)).toMatchObject({
      complete: true,
      clean: true,
    });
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
