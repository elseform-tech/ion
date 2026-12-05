# Reviewer evals

## Verification

Linux cloud checkout based on `f5bfb60`, Node 24.22.3, pnpm 10.34.9 and Vitest 5.1.2. Nine deterministic tests passed.
They exercised each accepted and faulty diff against its behavioral contract, ran the matched timestamp pair
through ion's reviewer pipeline with scripted replies, and checked how the scorer counts misses and false alarms.

The live check used opencode 1.19.6, ion's subagent runner and the bubblewrap sandbox, with
`pr-review-toolkit/code-reviewer` from catalog revision `0fbfda5`. The DeepSeek free model rejected one seeded case
because free usage was exhausted. A separate Nemotron free run rejected both the seeded case and its clean pair for
the same reason. Scoring the latter report recorded two incomplete reviews and zero graded reviews.

On 5 December, a live review identified a behavior change for NaN in the supposedly clean timestamp case. The
fixture now preserves that behavior, and its test checks both versions. Attaching the exact diff and behavior
brief also lets the reviewer work without reconstructing the change through shell commands.

On arm64 macOS with Seatbelt, the pinned reviewer completed all six cases on opencode DeepSeek V4.1 Flash Free
and all six on Grok 4.7 Build Fast. Each caught all three seeded defects and raised zero findings on the three
matched clean cases. The providers reported $0.0000 and $0.6267 respectively. These are one-repeat results for
this fixture set.

## Evidence

[Fixture results, provider output and saved report scoring](reviewer-evals.txt)

## Design Lab

The change adds a developer evaluation suite. The existing app screens and Design Lab still match.
