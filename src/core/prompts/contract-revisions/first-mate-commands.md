# The first mate's tools become commands

The captain approved the plan that asked whether the first mate's tools should follow the crew's into commands: yes, once commands had passed for crewmates.
Every typed tool's description and schema rode each of the first mate's requests, most of what a first message cost.

What the first mate is now told, while its runtime's switch is on (alpha builds; release builds are unchanged):

- It holds `app_command`, which runs the app's own commands and no other program, and `read_more`.
- The prompt lists each command's verb with its call template and a line on what it is for and when to call it, beside the tool's name that a saved direction or an older message may use.
- It reads the facts and decides a call is needed before it reads that verb's help, since a help read beside the facts tends to end in the call.
- It reads a verb's whole help before that verb's first call in a conversation, and again after a summary. The help is the tool's own description and parameters, with each tool they name written as its command and a rule they keep on another tool's field written out.
- Every sentence that named a tool names its command: the prompt, the tools' own words, wakes, context and refusals.

No rule is dropped or moved: each stays in the core, its tool's description, now read as help, or the refusal that states it.
With the switch on, the verb lines and the prompt's note add these rules, which only the first mate on commands hears:

- steer gives a crewmate work or a correction to act on, not news that asks nothing of it;
- settle leaves finished work open while its note is still on the captain's screen;
- create takes a repo id from context, never from a task key;
- emit shows a card that asks only the question still open or states one fact;
- a call that changes something or reaches someone is often not needed at all.

They also repeat, as second copies, rules whose home stays their tool's description or the host's refusal: a card id's characters, the Decline the app adds to a choice, a short title's three words, and when steer takes `--origin`.
With the switch off, every served sentence, tool and schema is unchanged.

Homes: how a command is called is the command tool's description and the prompt's list; everything else keeps its home.
The fixed context does not grow with the switch off and falls by more than half with it on.
