# A crew row's line wait without its place in line

INF-14700's answer, fix A (the captain's Start now): the first mate's conversation folded every 13 to 20 minutes, and crew rows resent only because a heavy run's place in line moved filled about 7.5 percent of it.
The context block's crew line keeps `line_wait` with the computer and the time the run joined, and drops how many runs wait ahead of it, so a row changes when its wait starts, moves to another computer or ends, never when only its place in line moves.
`crew_status` still counts the runs ahead in `line`, and the `line-wait` wake still carries the count in its facts.
The first mate's served prompt and tools are unchanged, so the fixed context does not grow.
