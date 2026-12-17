# The first mate reads a project itself

INF-10069's approved plan, part `firstmate-reads`: a read-only question about two named files started a crewmate whose every request carried its whole instructions, so the first mate now answers a small read itself.
The captain asked for the reads "via axi as much as possible", so they are two verbs of the first mate's command tool, never typed tools.

What the first mate is now told:

- While its commands are on, its command list holds `infinitary-project-axi read` (`read_project_file`) and `infinitary-project-axi search` (`search_project`), with each tool's own description and fields.
  The read's description is the one home of when to read: an ask that names its files, or that a few reads settle, it reads and answers on its own card; a wider survey, anything that changes a file and anything that needs a program run go to a crewmate as before.
  It also says the project's own instructions file is not read for it, so it reads that too when the answer depends on how the project works.
- With its commands off it holds neither, and its tool list and descriptions are unchanged.
- The core's three sentences that said all project work and every read beyond the typed tools were crewmate work now say "beyond what your tools read", true in both modes: with commands off its tools read no project.

The fixed context grows by about 10 tokens with commands off and by about 250 with commands on, the two verbs' lines in the command list.

Served sentences altered (`node scripts/served-sentences.ts --base a8c022f908`):

1. First mate prompt, core.
   - Before: You orchestrate; crewmates do all project work and investigations.
   - After: You orchestrate; crewmates do project work and investigations beyond what your tools read.
   - Mark: kept. Project work and investigations stay a crewmate's; what the first mate's own tools read is no longer counted among them.
2. First mate prompt, core.
   - Before: answer - the question is answerable from the context block, crew_status, supervision_log, or tasks.
   - After: answer - the question is answerable from the context block, crew_status, supervision_log, tasks or another read your tools give.
   - Mark: kept. The same four sources, and any other read the first mate's tools give.
3. First mate prompt, core.
   - Before: Work needing code, files, logs, git history, builds, reproduction or evidence beyond your typed tools is crewmate work.
   - After: Work needing code, files, logs, git history, builds, reproduction or evidence beyond your tools' reads is crewmate work.
   - Mark: kept. The same work is a crewmate's; "typed tools" became "tools' reads", since on commands the reads are no typed tools.
