# The freeze notice checks standing directions before it offers a card

The `freeze-recorded` wake told the first mate to offer a stall-diagnosis fix task on a decision card and to file or start nothing before the captain's choice.
It never mentioned standing directions, so a captain-origin direction saying to start such diagnosis at once with no card lost to the wake's own, later instruction each time a new version started (INF-13354's finding, built as INF-13361's app change).

What the first mate is now told, in both freeze wakes (the version summary and a saved single incident):

- After judging that investigation is worthwhile, it first judges whether a standing direction already says what to do with the app's stalls: when one says to start diagnosis, it starts the fix task now, cites that direction's `d:` id and shows no card.
- When an open task already investigates these stalls, it hands that task the notice instead.
- Otherwise it tells the captain once and offers the fix task on a decision card, as before.
- The closing sentence becomes "Unless a direction already answered, file or start nothing before their choice."

Home: the wake (`FREEZE_GUIDANCE` and `FREEZE_REPAIR` in `src/core/orchestrator/noticeWakes.ts`).
The host reads no direction's words; the first mate judges whether one covers the stalls.
No rule is added to the core or any tool, so the fixed context does not grow; each freeze wake grows by about sixty tokens.

Marked list (`node scripts/served-sentences.ts`): it lists no sentence, since it counts the fixed text and tools, not wakes.
The wake's two altered sentences, before and after:

1. Before: "Judge whether investigation is worthwhile; if it is, tell the captain once and offer a fix task in that project on a decision card whose first work is diagnosis, not a targeted repair."
   After: "Judge whether investigation is worthwhile. If it is, first judge whether a standing direction already says what to do with this app's stalls: if one says to start diagnosis, start a fix task in that project now whose first work is diagnosis, not a targeted repair, cite that direction's d: id, and show no card. If an open task already investigates these stalls, hand it this notice instead. Otherwise tell the captain once and offer that fix task on a decision card."
   Kept, narrowed: the card is offered only when no direction or open task already answers.
2. Before: "File or start nothing before their choice."
   After: "Unless a direction already answered, file or start nothing before their choice."
   Kept, narrowed the same way.
