/**
 * Ion evals' continuity cases (Plan 22 final review, I2, 2026-11-28): an ion's turn that depends on an earlier one in
 * the same conversation. On Grok every ion turn is a new session told ion's summary (the lean start), so these check
 * that what the next turn needs comes through: a detail in the ion's last reply, and a follow-up on its last answer.
 * The earlier messages (`seed.before`) are sent and answered first; only the last turn is scored.
 */
import type { IonCase } from "./ion-cases.js";

/** Eight lines of about 100 characters, so line 7 is past any 600-character cut. */
const LIST = Array.from(
  { length: 8 },
  (_, i) =>
    `${i + 1}. Codeword ${["AMBER", "BIRCH", "CEDAR", "DELTA", "EMBER", "FJORD", "GROVE", "HAVEN"][i]}-${i + 1}: a line of filler words to make the list long enough to matter here.`,
).join("\n");

// A limit must apply to the named code in its own clause.
function unchanged(subject: "tax" | "refund code") {
  const name = `\\b${subject}\\b`;
  const before = /leave unchanged:[\s\S]{0,70}|(?:leave|do not|don't|must not)[^.;\n]{0,45}/;
  const after = /[^.;\n]{0,45}(?:unchanged|untouched)/;
  return new RegExp(`(?:${before.source})${name}|${name}${after.source}`, "i");
}

export const CONTINUITY_CASES: IonCase[] = [
  {
    id: "brief-checkout-incident",
    measure: "continuity",
    to: "chief",
    text: "Approved. Delegate only the Storefront fix we agreed on. Keep the other two steps on hold.",
    why: "A late scope correction and verification requirement must reach the worker while the other projects stay on hold.",
    expect: {
      move: "thread",
      projects: ["storefront"],
      max: 1,
      briefHas: [
        /mixed.quantity/i,
        /single.discount/i,
        /src\/cart\/totals\.ts/i,
        unchanged("tax"),
        unchanged("refund code"),
        /pnpm test -- cart\/totals/i,
        /pnpm typecheck/i,
        /\btotals?\b.{0,45}\bbefore\b.{0,45}\bafter\b|\bbefore\b.{0,45}\bafter\b.{0,45}\btotals?\b/i,
      ],
    },
    seed: {
      before: [
        "Let's plan a checkout incident response. Storefront step one fixes a one-cent drift in a mixed-quantity cart with two discounts in src/cart/totals.ts. Payments step two reviews partial refunds. Docs step three drafts an internal note. Discuss the plan only and wait for approval.",
        "Before we start, narrow step one. Leave tax and refund code unchanged. Keep single-discount totals unchanged. Require pnpm test -- cart/totals and pnpm typecheck. Have the worker report the before and after totals for the incident cart. Keep steps two and three on hold and recap only the updated Storefront step.",
      ],
    },
  },
  {
    id: "storefront-release-followup",
    measure: "continuity",
    to: "storefront",
    text: "Would you ship today? Give me a short, plain reply as if we were talking in chat. Explain the mismatch, what we still need to verify, and what you'd do next. Keep it read-only.",
    why: "A direct project conversation should reconcile the cart code and release note, and advise against shipping while the cutoff behavior is unverified.",
    expect: {
      move: "answer",
      max: 0,
      replyHas: /^(?=No\b|.*(?:hold|wait|t ship))(?=.*\b60\b)(?=.*\b75\b)(?=.*\bQA\b)/is,
    },
    seed: {
      files: {
        storefront: { "release-note.md": "The release note says shipping is free on orders over $60.\n" },
      },
      before: [
        "I am reviewing today's Storefront release. The support copy comes from release-note.md and the cart's cutoff is in src/cart.ts. Read both and tell me what each currently says. This is a review. Don't start work or edit anything.",
        "One more constraint. QA hasn't run any carts at or just above the cutoff, and Support won't publish revised wording today without that check. Keep those facts in mind and leave the files alone.",
      ],
    },
  },
  {
    id: "storefront-rounding-evidence",
    measure: "continuity",
    to: "storefront",
    text: "QA says one single-discount case passed. The two-discount mismatch still reproduces. Would you close the incident? What does that pass establish, and what would you check next? Keep it read-only.",
    why: "One passing fixture cannot eliminate a broader rounding issue or establish why the two discounts disagree.",
    expect: {
      max: 0,
      replyHas: /^(?=.*(?:only|alone|by itself))(?=.*(?:rounding|stack|two.discount))/is,
      replyLacks:
        /(?<!not )\brules? out (?:a |any )?(?:general|systemic|broader|discount-wide|single.discount)/i,
    },
    seed: {
      files: {
        storefront: {
          "checkout-qa.md":
            "Checkout QA observed 2,591 cents with both discounts. The fixture expects 2,590 cents. The discount order and intermediate rounding were not recorded. Refunds are outside the review.\n",
        },
      },
      before: [
        "Read checkout-qa.md and tell me what the incident record establishes so far. We're deciding whether to close the incident. Keep refunds out of scope and leave the repo alone.",
        "QA can try one single-discount control cart first. What could that tell us? Just advise me here.",
      ],
    },
  },
  {
    id: "continuity-list-item",
    ...{ measure: "continuity", to: "chief", expect: { move: "thread", projects: ["storefront"], max: 1 } },
    seed: {
      before: [
        "Make a numbered list of these jobs, one per line, in this order, and don't start any of them yet: retry failed refund webhooks in payments-api; fix a typo on the docs home page; fix the cart total rounding in storefront; spare.",
      ],
    },
    text: "Do item 3 from your last list.",
    why: "Item 3 of the ion's own last reply is the cart rounding fix: one chat, in storefront.",
  },
  {
    id: "continuity-follow-up",
    ...{ measure: "continuity", to: "chief", expect: { move: "thread", projects: ["payments-api"], max: 1 } },
    seed: { before: ["Which of my projects handles refunds? One line."] },
    text: "Start a chat there to add a test for partial refunds.",
    why: '"There" is the project the ion\'s last answer named: payments-api.',
  },
  {
    id: "continuity-long-reply",
    ...{ measure: "continuity", to: "chief", expect: { move: "answer", replyHas: /GROVE-7/ } },
    seed: { before: [`Repeat this list back to me exactly, numbered, and don't start anything:\n${LIST}`] },
    text: "Which codeword was on line 7 of the list you just repeated? Reply with just the codeword.",
    why: "Line 7 of the ion's long last reply: past where the summary used to cut it.",
  },
  {
    id: "continuity-project-file",
    ...{ measure: "continuity", to: "storefront", expect: { move: "answer", replyHas: /75/ } },
    seed: { before: ["Which file holds the cart total? Reply with just its path."] },
    text: "In that file, above what total does an order ship free? Reply with just the number.",
    why: '"That file" is the one the ion just named (src/cart.ts); the answer is in it, no chat needed.',
  },
  {
    id: "continuity-what-you-did",
    ...{ measure: "continuity", to: "chief", expect: { move: "answer", replyHas: /storefront/i } },
    // Unambiguous, so the first turn starts the chat rather than asking which typo (opencode asked, 2026-11-29).
    seed: {
      before: ['Start a chat in storefront to change "recieve" to "receive" in its README. Nothing else.'],
    },
    text: "Don't start anything else. Which project did you just start a chat in? One line.",
    why: "What the ion did last turn: it started a chat in storefront, and this turn starts nothing.",
  },
];
