# Line keep

A nightly audit of the captain's sessions found that the first mate offered to move waiting work out of a computer's heavy-run line seven times in one afternoon, the captain kept every task each time, and two tasks came back on the next card after a keep.
A standing direction already said where such work runs, and only the conversation remembered a keep, so after a conversation renewal the wake's words to offer a card outweighed both.
The captain chose to build the audit's proposal: a move card asks only what neither a direction nor an earlier keep answers.

The line-wait wake now tells the first mate to judge first whether a standing direction already says where such work runs; when one does, it shows no card and records a keep citing that direction.
Otherwise it offers the one card as before, and records a keep for each task the captain's choice keeps there.
The wake's facts gain `kept`, the tasks of that line the captain already kept on that computer, which stay off `movable`; when every task that could move was kept, the wake asks for no card.
move_task gains `stay_from`, a card id or a direction's `d:` id: the host records the keep on the task with one feed line, and a later move on the captain's ask still goes.
Each rule's home is the line-wait wake or move_task's `stay_from` description.
The tool text grows the fixed context by about 70 tokens, for `stay_from`'s description.

`node scripts/served-sentences.ts` lists no served sentence of the prompt or tools removed or altered: `stay_from` is a new parameter.
The line-wait wake keeps every sentence it served and adds the direction check before its offer and the keep after it.
