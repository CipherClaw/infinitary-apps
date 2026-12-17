# The first mate's commands show a call template each

The captain chose, on the review of the first mate's two read commands, to give the first mate the crew's call templates, so a command's first use in a conversation no longer costs a help read.
Before this, the prompt asked the first mate to read a verb's whole help before its first call in a conversation, and again after a summary.

What the first mate is now told, while its runtime's switch is on (alpha builds; release builds are unchanged):

- Each line of its command list gives the call template of the command that runs the tool, in place of the bare command: the command, the verb, each required flag and the optional ones most of its calls send, with a placeholder each, and in brackets those passed only when they apply. The tool's name and its own description, whole, stay on the line.
- Under the list, the crew's own line: call a verb from its template, read `<command> <verb> --help` for a flag the template does not show, and `<command> <verb> --help --full` for a field's whole rule.
- The sentence on joining reads, or calls that need nothing from each other's answers, with `;` stays.

Homes: the template is built by the crew's template code (`verbCallTemplate`) over the tool's own parameters as its help reads them, so no field's rule is written a second time.
A verb the crew holds too shows what the crew's template shows; the first mate's own choices sit in its command table (`SEAT_COMMANDS`).
No rule is dropped or moved: each stays in the core, its tool's description or field, or the refusal that states it, and the help still serves every field's rule whole.
With the switch off, every served sentence, tool and schema is unchanged, so the tools-mode fixed context does not move.
