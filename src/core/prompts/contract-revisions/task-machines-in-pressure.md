# A task's machines count in the memory-pressure wake

INF-14672, from finding 2 of the nightly session audit, which the captain chose to start: a Linux container or virtual machine a task started now counts as that task's memory in the resource-pressure facts, when that task's folder, registered stop or name ties it (docs/helper.md, "A task's machines").
Its one home is the resource-pressure wake, whose sentence on attribution said task use came only from known process trees, which was no longer true.

Altered served sentence, in the resource-pressure wake (renderWake), which the prompt-budget readings do not include:

- Before: "Task use is attributed only to known process trees; everything else is unclaimed, resident bytes may count shared pages more than once, and missing facts are unknown."
- After: "Task use is attributed only to known process trees, programs working in a task's folders, and container or virtual machines one task's folder, registered stop or name ties; everything else is unclaimed, resident bytes may count shared pages more than once, and missing facts are unknown."
- Mark: kept, reworded to name what the facts now count. It was already stale for programs working in a task's folders.

It adds no fixed-context tokens: the wake is served only when a memory warning opens.
