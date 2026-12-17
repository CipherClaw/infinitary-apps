# Every outside action that waits on work says when it can happen

INF-14081 traced why steps such as telling someone a fix shipped kept appearing at the merge, before the release that held the fix: a side-effect task or a step that named no moment was silently filed at the merge.
The captain approved its plan's part step-moment and asked that nothing here prefer one kind of release: each person's own standing direction, or how their project ships, says which moment fits.

What the first mate is now told:

- A side-effect task blocked by any task but a step for the captain, filed with create_task or turned into one with update_task, names its moment: merge, tag with an optional moment_tag, or waits_for, an outside event such as a deploy run. Leaving all three out is refused, with every answer named. create_task gains `waits_for`, and update_task keeps an explicit merge.
- An investigation counts as a wait for a side-effect task, unlike for a step: the host carries an answer's wait onto the work built on it, so a reply filed after an investigation ends up waiting on that work's merge. The captain chose this on the review of this change. A wait update_task's blocked_by or link_tasks adds to a side-effect task with no moment is refused the same way; the host's own carries are not.
- A step for the captain on a plan, merge or first mate card that waits on work - its card's merge, or a prerequisite that ships - names at_merge true, moment tag with moment_tag, or waits_for. Every emit_card step lists its prerequisites, [] when none. Filing the step sets that wait.
- The corrections wake's step for a release or another event now names `waits_for` beside moment tag, where it named an update_task hold made after filing, since create_task now asks for the moment as it files.
- Two new wakes: `steps-moment-unsaid`, when a computer running an older Infinitary sends a merge card whose steps name no moment, which are taken and filed at the merge; and `moments-unsaid`, once after the update, naming open steps, side-effect tasks and kept steps that still wait on a merge with no moment.

What a crewmate is now told:

- emit_card's `required_actions` gives every step its prerequisites, [] when none, and a step that waits on work names at_merge true, moment tag with moment_tag, or waits_for, as the first mate's does; `when` stays a plan card's step only.

Homes: the task's rule is create_task's `moment` and `waits_for` parameters and the outside-actions guide; the step's rule is emit_card's `required_actions` description; the plan card's at_merge is its core sentence; the notices are their wakes.
The first mate's fixed context grows by about one hundred tokens for the parameter and description words, and the crewmate's by about forty for the step sentence.

Marked list (`node scripts/served-sentences.ts`):

1. Crewmate and first mate, tool `emit_card` · `required_actions`, and the crewmate's `--required-actions`: the opening sentence is kept, with prerequisites now "task keys, or a plan card's part or step ids, [] when none".
2. Crewmate, tool `emit_card` · `required_actions`, and `--required-actions`, "{question, values}, waits_for?", "and moment?", "tag with moment_tag?" and "as a part's.": moved to "A step that waits on work, its card's merge or a prerequisite that ships, says when it can be done: at_merge true once that work merges; moment tag, with moment_tag? as a part's, once one of the project's tags holds it; or waits_for {integration, event, filter?, why} naming an outside event, such as a deploy run.", now served to both roles.
3. First mate, tool `create_task` · `moment`: kept, with "(the default)" replaced by "one waiting on any task but a step, an investigation included, names this or waits_for", since leaving it out no longer means the merge.
