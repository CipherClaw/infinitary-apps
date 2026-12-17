# A check with a kept secret asks once, on the Secrets card

Finding 1 of INF-13309's session audit, which the captain chose to build ("Start a task now to build it").
A crewmate testing something with a kept key asked on its own consent card, then Secrets asked again for the same use.
The crew's validation rule (`RIGOR_SAFETY`) now names Secrets' own card beside an integration's: it is the consent for a check that needs a kept secret, so the crewmate raises no card of its own and writes in the request's reason the check, what it may cost and that the check's yes lasts for the rest of the task; a run a saved decision or the task's allowance starts with no card is covered for the key only.
The captain's Allow that starts such a run is kept on the task's Already allowed list, apart from the key's permission, which Secrets alone keeps (`docs/secrets.md`, "One yes for a check and its key").
Its homes: the rule in `RIGOR_SAFETY`; `inject`'s help says what `--reason` carries; the `secrets-use-started` wake and the crewmate's Secrets line say the Allow covers the check the reason named and nothing beyond it.
The first mate's fixed context is unchanged: every line is served to crewmates only.

The altered served sentences, from `node scripts/served-sentences.ts`:

Crewmate, removed or altered sentences: 1.

1. prompt
   - Before: Listing or naming a reference grants no access, and approval to use a secret does not authorize an external action.
   - After: Listing or naming a reference grants no access, and approval to use a secret authorizes no external action beyond the check its request's reason named.
   - Mark: kept. It still says approval to use a secret is not consent for an external action, and now names the one exception this change adds.

Crewmate, added sentences: 3 (the altered one above, and two in `RIGOR_SAFETY`).

- A check that needs a kept secret asks once too, on Secrets' own card: its request's reason names the check, what it may cost (a sign-in's allowance, money beyond the key or real data included) and that the check's yes lasts for the rest of this task, and the captain's Allow there is kept on the Already allowed list.
- A run a saved decision or the task's allowance starts with no card is covered for the key only; its check still needs a yes.

First mate, removed or altered sentences: 0.
