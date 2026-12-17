# Command templates show the flags crewmates look up

INF-9709's approved plan, part `command-templates` (the captain chose "Fix the causes in alpha, then read a second day"): a day of alpha crewmate work on commands read 177 of 206 Claude build sessions reading help, 1,535 reads, carried at about 1,942 tokens per later call, and refused 25 calls for their form (one-action cards and wrong browser hand-off shapes, JSON flags that did not parse, unknown flags such as `--check-back-minutes`).

## What a crewmate served commands now reads

- Each verb's call template shows, in brackets after the flags every call sends, the optional flags the next call after a help read most often added on that day: report's check_back, tasks' `--field` and `--limit`, emit's `--actions` and `--asking`, check's `--diagnosis`, write's `--body` and `--allowance`, workflow's `--job-id` and `--limit`, and artifact's `--list`; followup's `--short-title`, open's `--presentation` and emit's `--id` and `--body-file` sit unbracketed, since most calls send them.
  Home: the verb's entry in `APP_TOOL_COMMANDS` (`src/core/axi/appToolRegistry.ts`).
- A JSON shape longer than 200 characters shows as the field's own flag with `<json|@file>`; a small object shows as one flag per field and a switch bare (`verbCallTemplate`).
- Under emit's template sit two sentences of emit_card's own text: the card mechanics' "A decision gives 2 or 3 actions and marks exactly one default, ..." and, where emit_card takes browser_handoff, the hand-off's rule below.
  Home: the tool's description and its browser_handoff field; the registry names each by its opening words (`rulesUnder`), so neither is written a second time.
- A `--<flag>-json` value written `@<file>` is read from that file where the seat has files, as help's `forms` already said; screening sessions sent `--parts-json @parts.json` and were refused (`jsonFlagText`).
  This reaches the first mate's commands too, though its seat has no files and so reads no `@file`.
- An object of at most three plain fields also takes one flag per field, `--<flag>-<field>`, such as `--check-back-minutes` and `--check-back-waiting-for`, and help's `forms` says so once (`flatFields`).
  This reaches the first mate's commands too, since they share the crew commands' parser and help.
- The crewmate's emit_card browser_handoff sentence is reworded to state the rule the host enforces, exactly one open-browser action, without the "e.g." that cut it into three sentences.

The commands block for a crewmate holding every bridged tool grows from 3,278 to 4,314 characters, about 820 to 1,079 tokens.
`tests/crewmate-fixed-context.test.ts` counts emit's two rule lines with the described descriptions, and the captain raised the templates' cap there from 720 to 900 tokens, since the screening round measured fewer help reads with no case passing less often.
No tool's typed description changes except the hand-off sentence below; the first mate's prompt and tools are unchanged.

## Marked served sentences

From `node scripts/served-sentences.ts`:

1. tool emit_card · browser_handoff
   - Before: Ordinary decision naming site and why, with one { kind: "open", target: "browser" } action labeled as their step (e.g.
   - After: A hand-off is a decision naming site and why, with exactly one action whose effect is { kind: "open", target: "browser" }, labeled as their step such as Open browser and sign in, beside one such as Leave waiting.
   - Mark: kept (says all it did, and that the one action is exactly one).
2. tool emit_card · browser_handoff
   - Before: Open browser and sign in) beside e.g.
   - Mark: moved ("labeled as their step such as Open browser and sign in, beside one such as Leave waiting.").
3. tool emit_card · browser_handoff
   - Before: Leave waiting.
   - Mark: moved ("beside one such as Leave waiting.").
4. command infinitary-card-axi emit · --browser-handoff
   - Before: Ordinary decision naming site and why, with one { kind: "open", target: "browser" } action labeled as their step (e.g.
   - Mark: kept, as 1.
5. command infinitary-card-axi emit · --browser-handoff
   - Before: Open browser and sign in) beside e.g.
   - Mark: moved, as 2.
6. command infinitary-card-axi emit · --browser-handoff
   - Before: Leave waiting.
   - Mark: moved, as 3.
