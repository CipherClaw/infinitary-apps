# A card shows its options in the open

An outside request found a decision card that put several choices in short-label dropdowns, so the reader had to open each one to see the options and guess what each led to.
The captain approved the plan to tell every author, with no check refusing a card (INF-11791, its enforce answer: guidance).

The card questions part, which every crewmate and the first mate's questions guide read, now says after its first sentence: "Show each option in the open as a radio button or checkbox, so the captain reads every label, with what it gets and gives up, without opening anything; keep <select> for a long list of like names, such as projects, models or a release's changes."
It leans on the existing option rule, whose label says what each option gets and gives up, which a dropdown hides.

Its home: the core card contract (`CARD_AUTHORING_PARTS` in `src/core/prompts/cardContract.ts`).
The first mate's fixed context does not change, since the part reaches it through its questions guide; each crewmate prompt grows by about 50 tokens.
No served sentence is removed or altered.
