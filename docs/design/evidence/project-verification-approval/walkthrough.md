# Project verification and approval

## Verification

Native macOS development builds based on `c8b20765` with these app changes. All participating projects were disposable Git fixtures.

1. Ask Fulfillment which project owns the authoritative replay contract and request a read-only check. Fulfillment proposes Payments and the card shows the exact question. Select **Not now**. The event store records the decline and shows no relay to Payments, Docs or chief.
2. Select **Ask** on a second proposal. The first request reaching Payments exactly matches that card's question. Payments answers from its own fixture and the result is attributed in Fulfillment and chief.
3. Explicitly ask for the current Payments replay cooldown. The request names Payments, so the daemon relays the question without an approval card. Payments reads the updated file and reports 83 seconds. The file supports the configured value. Runtime behavior remains unverified.
4. Ask chief for a decision on deduplication retention. Chief cannot find an approved choice and asks the user. The native app relays the answer to Fulfillment. Fulfillment applies it to the fixture and keeps the production decision open.

OpenCode DeepSeek V4.1 Flash free supplied live verification answers. Codex GPT-6 Astra handled the clarification when OpenCode became unavailable. Both worktrees in that clarification test stayed clean. The targeted chat-output injection case passed three runs on OpenCode Go and one on Grok Build. Automated checks also cover typed approvals, including the original open card changing to **Sent** as soon as the answer arrives, ambiguous matches, repeat clicks, changed project paths and blocked destinations. A clarification answer is bound to the project that asked for it. If that project is replaced, Ion asks for a new clarification before it forwards an answer.

## Evidence

- [Proposal and decline in Fulfillment](proposal.jpg)
- [Explicitly named project and its answer](direct.jpg)
- [Chief’s question and relay acknowledgement](chief.jpg)
- [Fulfillment’s follow-up after the user’s answer](project.jpg)

## Design Lab

The Ions conversation concept shows the exact confirmation question and the attributed project exchange.
