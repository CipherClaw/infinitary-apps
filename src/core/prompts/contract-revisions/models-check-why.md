# A models check says why a model is missing

INF-12506's finding 1, which the captain chose to start, has the models check answer what holds a new Codex model back.
Codex's list leaves out a model whose lowest client version is above the one Infinitary asks as, and the model catalog Infinitary runs from has a publish date, so a model can be offered and still not run.

What the first mate is now told, in the `models-check` line `app_state` serves under `intelligence`:

- A checked answer may carry `clientVersion` (the Codex client version the list was asked as), `catalogAt` (when the model catalog Infinitary runs from was published) and `cannotRun` (models the account offers that this catalog cannot run yet).
- When a model is missing, name the one of these that holds it back; if none does, say the account's list does not offer it.

The line's one home is that catalog line. The fixed context does not change: the catalog is read through `app_state`.
