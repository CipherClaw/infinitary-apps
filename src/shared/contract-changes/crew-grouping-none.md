The look's `crewGrouping`, and the `grouping` that `inf:settings:crew-grouping:get` and `inf:settings:crew-grouping:set` read and set, may be `none`: every crewmate whose computer is in reach sits on the first mate's ring.
A view or phone without this change is never sent `none`: its look leaves `crewGrouping` out, and the pair answers `computer`, so it groups by computer.
A phone with this change keeps its own grouping and calls `inf:settings:crew-grouping:get` only to start from its home's choice once; it never sets its home's.
