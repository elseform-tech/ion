# Reviewer evals

## Verification

Linux cloud checkout based on `f5bfb60`, Node 24.22.3, pnpm 10.34.9 and Vitest 5.1.2. Nine deterministic tests passed.
They exercised each accepted and faulty diff against its behavioral contract, ran the matched timestamp pair
through ion's reviewer pipeline with scripted replies, and checked how the scorer counts misses and false alarms.

The live check used opencode 1.19.6, ion's subagent runner and the bubblewrap sandbox, with
`pr-review-toolkit/code-reviewer` from catalog revision `0fbfda5`. The DeepSeek free model rejected one seeded case
because free usage was exhausted. A separate Nemotron free run rejected both the seeded case and its clean pair for
the same reason. Scoring the latter report recorded two incomplete reviews and zero graded reviews. Live reviewer
quality and a Grok confirmation remain unverified.

## Evidence

[Fixture results, provider output and saved report scoring](reviewer-evals.txt)

## Design Lab

The change adds a developer evaluation suite. The existing app screens and Design Lab still match.
