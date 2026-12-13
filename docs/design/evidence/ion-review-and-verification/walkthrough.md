# Ion review and project verification

## Verification

Native macOS development build based on `62b5e0c2` with the app changes under review. The live Codex GPT‑6.2 Sol run used disposable Storefront, Payments, and Fulfillment Git repositories.

1. In Fulfillment, submit a verification question asking whether Payments preserves `event_id` on replay. The Payments ion checked its local contract and fixture. It reported the missing guarantee and the evidence needed to establish one. The attributed answer appeared in Fulfillment and ion chief.
2. Send chief a release request covering all three projects and include the recorded Payments answer. Open a worker chat from its project’s card. The delivered brief is open beside the chat. Each project ion reviewed and reported its worker’s evidence. The three worker worktrees stayed clean.
3. After the last report, chief began the combined review and recommended holding the release. Ion saved all 3,054 characters of the model’s review. Expand **Review evidence** to see the project findings and follow-up checks. Chief took about 159 seconds to post its delegation acknowledgement while it inspected worker history.

Two targeted Grok checks passed. OpenCode hit its usage limit before its planned three-run evaluation completed.

## Evidence

- [Event sequence from the release request to chief’s final review](review-sequence.txt)
- [Delivered worker brief](delivered-brief.jpg)
- [Chief’s recommendation](final-native.jpg)
- [Expanded review evidence](review-expanded.jpg)
- [Upstream verification in Payments](upstream-native.jpg)
- [Attributed answer in Fulfillment](relay-return.jpg)

## Design Lab

The Ions conversation concept shows the report count, review transition, expanded review evidence, and cross-project verification controls.
