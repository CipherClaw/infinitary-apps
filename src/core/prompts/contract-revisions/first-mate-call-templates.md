# The first mate's commands show a call template each

The captain chose, on the review of the first mate's two read commands, to give the first mate the crew's call templates, so a command's first use in a conversation no longer costs a help read.
Before this, the prompt asked the first mate to read a verb's whole help before its first call in a conversation, and again after a summary.

What the first mate is now told, while its runtime's switch is on (alpha builds; release builds are unchanged):

- Each line of its command list gives the call template of the command that runs the tool, in place of the bare command: the command, the verb, each required flag and the optional ones most of its calls send, with a placeholder each, and in brackets those passed only when they apply. The tool's name and its own description, whole, stay on the line.
- Under a verb's line, the field rules a first call breaks when no help read comes before it, each the field's flag, as the template writes it or a list's JSON flag, and then the sentence of the field's own description: emit's action buttons with their ids, the title and short title limits under create, spawn and update, a free constraint's text under create and spawn, and blocked_by, required for when-ready, under create. Update's template shows, in brackets, the title and short title that make an unstarted task an approved plan's piece.
- Under the list, the crew's own line: call a verb from its template, read `<command> <verb> --help` for a flag the template does not show, and `<command> <verb> --help --full` for a field's whole rule.
- The sentence on joining reads, or calls that need nothing from each other's answers, with `;` stays.
- The sentence "Before a verb's first call in a conversation, and again after a summary, read `<command> <verb> --help --full`: it gives the verb's flags and each one's rule." is gone.

In every mode, two field descriptions say "such as" where they said "e.g.", so the sentence a template line takes ends where the rule does: create_task's title, which now ends with a full stop, and the short title every title-writing tool shares.

Homes: the template is built by the crew's template code (`verbCallTemplate`) over the tool's own parameters as its help reads them, and each rule line is read from its field's own description by the crew's rule code (`ruleSentence`), so no field's rule is written a second time.
A verb the crew holds too shows what the crew's template shows; the first mate's own choices, fields and the rule lines' opening words, sit in its command table (`SEAT_COMMANDS`).
No rule is dropped or moved: each stays in the core, its tool's description or field, or the refusal that states it, and the help still serves every field's rule whole.

Cost: in one round of the command evaluation on each version at the same base, 342 trials each, the templates and rule lines add about 1,300 tokens to every request (a first request of 13,810 tokens became 15,109). Help reads fell from 344 to 9 and requests per trial from 3.62 to 3.00, so input per trial fell from 60,153 to 49,075 tokens, 18% less, and refused calls from 79 to 39.

Served sentences altered (`node scripts/served-sentences.ts`, based on the templates change this builds on), each marked kept, since it says all it did:

- First mate, create_task's title: "Sentence-case title saying what it does (max 64 chars), e.g." with "\"Ship the bridge to alpha\", not its place in a plan" is now "Sentence-case title saying what it does (max 64 chars), such as \"Ship the bridge to alpha\", not its place in a plan." Kept.
- First mate, create_task's short title, and the crew's file_followup and start_program short titles, as tools and as commands: "Its name in at most 3 words and 24 chars, in the title's language, where a label holds only a few words, e.g." with "\"Bridge alpha\"." is now "Its name in at most 3 words and 24 chars, in the title's language, where a label holds only a few words, such as \"Bridge alpha\"." Kept.
