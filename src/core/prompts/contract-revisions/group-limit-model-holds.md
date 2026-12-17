# The cut-off wakes name a model group's own spent limit

An Antigravity account's usage report names groups of models that share a limit, such as "Gemini Models" and "Claude and GPT models", and the captain's approved plan for #982 holds only the models of a group whose limit is spent, while the account's other groups serve on.
Such a hold is not one for usage credits, so the `provider-cut-off` wake gains an optional `limit`, the group's name as the provider gives it, beside its `model`.
With it the wake says the provider's own limit for that group is used up, that the crewmates on that group's models are paused while its other models serve, and that nothing is sent to the model until a reading shows room in that limit again or it resets.
steer_crewmate's answer for a message a held lane keeps names the group's spent limit the same way.
A hold with no `limit` keeps the usage-credits words.
The allowance line in the context block gives an account whose every limit names its models one part listing each group's room, such as `google-antigravity gemini models 98%, claude+gpt models 0% (resets ...)`, where before such an account had one account-wide number and now would otherwise drop out of the line.
Each rule keeps its single home, the wake, the steer answer and the allowance line; no rule moves, and the fixed context does not change.
