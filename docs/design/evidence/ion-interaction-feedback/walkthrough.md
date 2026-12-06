# Ion progress and answer confirmation

## Verification

The native macOS build ran an isolated profile with synthetic project and question data. Codex handled ion chief's broad status request. During that turn, the app displayed “Checked recent chats” after the recorded chat list call. The transient progress row disappeared when the reply arrived.

The project ion opened a pending card. After choosing “Wait for another review,” the card retained that choice and showed “Answer sent to the chat.” The daemon recorded both the answer message and the resolution in the originating chat. The compact window was 900 × 700. The widest native window available on the display was 1440 × 787. The test app and daemon were closed.

## Evidence

- [Live chief progress](chief-progress-compact.jpg)
- [Confirmed answer in the compact window](answer-confirmation-compact.jpg)
- [Confirmed answer in the wide window](answer-confirmation-wide.jpg)

## Design Lab

The Ions conversation concept shows the inline tool progress label in the existing thinking bubble. The Ions question mockup displays the selected option and delivery confirmation after the option is clicked.

## Original chat preview and concurrent delegation

The follow-up native build used the desktop changes on `04d33eb5` and the matching local daemon. The project Ion displayed one question when the seeded transcript contained both a question card and a quoted repeat. Choosing “Wait for another review” showed “I sent your answer to the chat that asked.” “Preview original chat” opened the original chat on the right, with the selected answer visible and the Project Ion composer still available. Verified at 900 × 700 and at the display’s maximum native size of 1440 × 787. The seeded source chat's later attempted restart failed. The preview and delivery evidence cover the recorded answer, and the worker test below used live workers.

In the same isolated native session, one message to ion chief started two Codex GPT‑6.2 Sol workers in different synthetic projects. Juniper Workshop started at 20:15:47.504 UTC and Paper Orchard at 20:15:51.017 UTC. Paper Orchard finished at 20:16:13.184 UTC and reported 2 headings. Juniper Workshop finished at 20:16:32.734 UTC and reported its first heading after the tester declined an unrelated bundled Git command. Both results matched their README files and both source projects stayed clean. The test app and daemon were closed.

- [Original chat preview at 900 × 700](side-preview-compact.jpg)
- [Original chat preview at 1440 × 787](side-preview-wide.jpg)
- [Two live worker chats running](two-live-workers.jpg)

The Design Lab question example uses the same answer receipt and preview action.

## Model-written replies

The signed native QA build used the conversation changes over `04d33eb5`, with one isolated profile and only synthetic data. With briefing enabled and no projects or open work, the daemon recorded a completed Codex turn before it posted one conversational sentence. The same sign-off sent to chief and Juniper Workshop produced different replies. Both replies had a completed Codex turn tied to the same event run ID. The worker model was Codex GPT‑6.2 Sol.

Chief again delegated two independent README checks in one message. Each project Ion showed chief’s task brief together with its worker card, with no second acknowledgment. Both workers ran concurrently and returned the expected answers. Paper Orchard finished after the tester declined an unrelated Git command. Both source repositories stayed clean. The native app and daemon were closed.

- [Quiet-day briefing written by Codex](quiet-day-live.jpg)
- [Chief’s sign-off](chief-signoff.jpg)
- [Project Ion’s sign-off](project-signoff.jpg)
- [Handoff in the 900 × 700 window](project-handoff-compact.jpg)
- [Handoff in the 1440 × 787 window](project-handoff-wide.jpg)

Review then tied echoed questions to the turn that opened their card and verified that an intervening status stays visible. The sign-off keeps the configured model and interrupt controls while using read-only tools. Progress can start from observed background work and returns to “Still working” after a quiet interval. Those changes were exercised in focused integration and desktop tests. The answer label now says “Answer recorded for the original chat” because a busy chat can queue the reply.
