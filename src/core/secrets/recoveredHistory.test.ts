import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RootKeys, sha256 } from "./custody";
import type { CountedEntry, Counting } from "./historyCounts";
import {
  type HistoryItem,
  type JournalSnapshot,
  type RecoveredHistory,
  UseJournal,
} from "./journal";

// Intent: INF-14407, seen while fixing INF-14396 - one secret used once,
// backed up, restored on the same computer and used again read "3 uses" in
// Settings → Secrets → Use history, listing the first use twice and the
// backup's copy above the newer use. Use history lists each use once and
// newest first, so its count and order match the uses that ran
// (docs/secrets.md, "History" and "Recovery boundary").
// Rule: whatever restores carried them, Use history lists each use once, by
// the request it was asked under - this home's own copy when its journal
// holds one, else the copy the earliest restore kept - in the order the uses
// were asked.
// Bounded check: two uses asked in either order; this home's journal holding
// neither, the older or newer one, or both; a restore already kept beside the
// journal carrying each use not at all, under its own request, under the name
// a backup made after a restore gives it, or both, and kept once or, as an
// earlier build kept the same backup restored twice, twice; and the restore
// being staged carrying each use not at all, under its own request or under
// the name two restores give it: 1,674 cases on the real restore and history.

const keys = async () => {
  const opened = await RootKeys.open(disposableCustody(), { initialize: true, hasRecords: false });
  if (typeof opened === "string") throw new Error(opened);
  return opened;
};

/** Two requests the crew made and the person refused, each under the request a real use gets (`randomUUID`). */
const USES = {
  deploy: {
    request: "6f1c2a9e-0b7d-4e3a-9c51-2d8e7f4a1b06",
    task: "deploy-task",
    program: "/bin/sh",
    secrets: ["website-deploy"],
    reason: "Deploy the website to staging",
  },
  calendar: {
    request: "c0d9e8f7-1a2b-4c3d-8e5f-6a7b8c9d0e1f",
    task: "planning-task",
    program: "/usr/bin/calendar-reader",
    secrets: ["calendar"],
    reason: "Read my next planning meeting",
  },
} as const;
type Use = keyof typeof USES;
const BOTH: Use[] = ["deploy", "calendar"];

/** The restore kept beside the journal, the same backup kept again, the restore before them, and the one being staged. */
const KEPT = "2b7e1516-28ae-4d2a-a6f7-15880928cf4f";
const KEPT_AGAIN = "7c4e2f18-9b3a-4d65-a1e7-0f8d6c5b4a39";
const FIRST = "9a3f5c1e-7d24-4b68-8e0a-3c5f7d9b1e2a";
const STAGED = "e4d1c9a2-5b6f-4e78-9a0b-1c2d3e4f5a6b";

/**
 * How a restore's backup carries a use: under its own request, as a backup of
 * the home that asked it does; under the name a backup made after a restore
 * gives it (`recovered:<collection>:`, once for each restore that carried
 * it); or both, as a backup of a home an earlier build restored on the
 * computer that asked it does.
 */
type Form = "asked" | "carried" | "both";
type Carried = [Use, "asked" | "carried"][];

/** Every way a restore carries the two uses, given the forms it may carry each in. */
function carriedLists(forms: Form[]): Carried[] {
  const entries = (use: Use, form: Form | undefined): Carried =>
    form === undefined
      ? []
      : form === "both"
        ? [
            [use, "asked"],
            [use, "carried"],
          ]
        : [[use, form]];
  const each = [undefined, ...forms];
  return each.flatMap((deploy) =>
    each.map((calendar) => [...entries("deploy", deploy), ...entries("calendar", calendar)]),
  );
}

/** A use as a backup carries it (`secretHistorySchema`). */
function asItem(use: Use, at: number) {
  const { request, task, program, secrets, reason } = USES[use];
  return {
    request,
    intent: `task:${task}:${request}`,
    program,
    secrets: [...secrets],
    reason,
    requestedAt: at,
    state: "denied" as const,
  };
}

/** A collection as a restore keeps it beside the journal, the backup's uses as it carried them. */
function collection(
  id: string,
  home: string,
  carried: Carried,
  dates: Record<Use, number>,
  carriedAs: string,
): RecoveredHistory | undefined {
  if (carried.length === 0) return undefined;
  return {
    id,
    home,
    at: 10_000,
    uses: carried.map(([use, form]) => {
      const item = asItem(use, dates[use]);
      return form === "asked"
        ? item
        : {
            ...item,
            request: `${carriedAs}${item.request}`,
            recoveredFrom: "home-before-two-restores",
            recoveredAt: 500,
          };
    }),
  };
}

/** The journal lines the owner writes for a request the person refused. */
function linesOf(use: Use, at: number): JournalSnapshot["entries"] {
  const { request, task, program, secrets, reason } = USES[use];
  return [
    {
      at,
      entry: {
        kind: "requested",
        request,
        intent: `task:${task}:${request}`,
        inputDigest: sha256(request),
        digest: sha256(`checked ${request}`),
        secrets: [...secrets],
        program,
        reason,
        rule: "ask",
      },
    },
    { at, entry: { kind: "ended", request, state: "denied" } },
  ];
}

type Copy = "own" | "kept" | "again" | "staged";

/** Which use a listed item is and whose copy it is, read from its words and request. */
function listedAs(item: HistoryItem): [Use | undefined, Copy | string, boolean] {
  const use = BOTH.find((one) => USES[one].reason === item.reason);
  const copy = BOTH.some((one) => USES[one].request === item.request)
    ? "own"
    : item.request.startsWith(`recovered:${KEPT}:`)
      ? "kept"
      : item.request.startsWith(`recovered:${KEPT_AGAIN}:`)
        ? "again"
        : item.request.startsWith(`recovered:${STAGED}:`)
          ? "staged"
          : item.request;
  return [use, copy, item.recoveredFrom !== undefined];
}

describe("recovered use history", () => {
  it("lists each use once, by the request it was asked under, in the order asked, whatever restores carried it", async () => {
    const root = await keys();
    type Case = {
      dates: Record<Use, number>;
      own: Use[];
      kept: Carried;
      twice: boolean;
      staged: Carried;
    };
    const cases: Case[] = [
      { deploy: 1000, calendar: 2000 },
      { deploy: 2000, calendar: 1000 },
    ].flatMap((dates) =>
      ([[], ["deploy"], BOTH] as Use[][]).flatMap((own) =>
        carriedLists(["asked", "carried", "both"]).flatMap((kept) =>
          (kept.length > 0 ? [false, true] : [false]).flatMap((twice) =>
            carriedLists(["asked", "carried"]).map((staged) => ({
              dates,
              own,
              kept,
              twice,
              staged,
            })),
          ),
        ),
      ),
    );
    expect(cases).toHaveLength(2 * 3 * (1 + 15 * 2) * 9);
    const run = async ({ dates, own, kept, twice, staged }: Case): Promise<string | undefined> => {
      const dir = scratchDir("secrets-recovered-history-");
      const earlier = [KEPT, ...(twice ? [KEPT_AGAIN] : [])].flatMap(
        (id) => collection(id, "home-two-restores-ago", kept, dates, `recovered:${FIRST}:`) ?? [],
      );
      await UseJournal.restore(
        dir,
        root,
        {
          entries: [...own]
            .sort((a, b) => dates[a] - dates[b])
            .flatMap((use) => linesOf(use, dates[use])),
          recovered: earlier,
        },
        collection(
          STAGED,
          "home-before-restore",
          staged,
          dates,
          `recovered:${KEPT}:recovered:${FIRST}:`,
        ),
      );
      // Worked out from the rule: each use any of them holds, once, in date order.
      const expected = BOTH.filter(
        (use) =>
          own.includes(use) ||
          kept.some(([one]) => one === use) ||
          staged.some(([one]) => one === use),
      )
        .sort((a, b) => dates[a] - dates[b])
        .map((use): [Use, Copy, boolean] => {
          const copy = own.includes(use)
            ? "own"
            : kept.some(([one]) => one === use)
              ? "kept"
              : "staged";
          return [use, copy, copy !== "own"];
        });
      const listed = (await UseJournal.open(dir, root)).history().map(listedAs);
      return JSON.stringify(listed) === JSON.stringify(expected)
        ? undefined
        : `${JSON.stringify({ dates, own, kept, twice, staged })} listed ${JSON.stringify(listed)}, the rule lists ${JSON.stringify(expected)}`;
    };
    // Each case writes and syncs its own journal. A few run side by side to
    // share the waits; more only queue on the disk, which slows the syncs of
    // other test files running beside this one past their time limits.
    const wrong: string[] = [];
    for (let at = 0; at < cases.length; at += 4)
      for (const failed of await Promise.all(cases.slice(at, at + 4).map(run)))
        if (failed) wrong.push(failed);
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 300_000);

  it("after a restore on the same computer, a fold that counts an app sign-in's use leaves no recovered copy of it", async () => {
    // A recovery backup carries an app sign-in's newest uses whole, and the
    // journal later counts them on a counted line (docs/secrets.md,
    // "History"); Use history then lists the use once, inside the count.
    const root = await keys();
    const home = await UseJournal.open(scratchDir("secrets-recovered-home-"), root, () => 1000);
    const request = "3e7a9c1b-5d2f-4a6e-8b0c-9d1e2f3a4b5c";
    await home.append({
      kind: "requested",
      request,
      intent: "sign-in:web-search",
      inputDigest: sha256(request),
      digest: sha256(`checked ${request}`),
      secrets: ["exa-search-key"],
      program: "Web search",
      reason:
        "Infinitary searches the web with Exa for a crewmate, as your Web search list allows.",
      rule: "ask",
    });
    await home.append({ kind: "approved", request, method: "sign-in" });
    await home.append({ kind: "consumed", request });
    await home.append({ kind: "completed", request, exitCode: 0 });
    // What a recovery backup holds (`recoverySealing.ts`): the whole uses alone.
    const backup = home.history().filter((item) => !item.counted);
    expect(backup.map((item) => item.request)).toEqual([request]);

    const dir = scratchDir("secrets-recovered-restored-");
    await UseJournal.restore(dir, root, await home.snapshot(), {
      id: STAGED,
      home: "home-before-restore",
      at: 2000,
      uses: backup,
    });
    // Every settled app sign-in use counts once one waits, so this opening folds it on disk.
    const counting: Counting = { keep: 0, at: 1, day: () => "2026-12-16" };
    const listed = (await UseJournal.open(dir, root, () => 3000, counting)).history();
    expect(listed.map(({ counted, recoveredFrom }) => [counted?.uses, recoveredFrom])).toEqual([
      [1, undefined],
    ]);
  });
});

// Intent: INF-14489, found while fixing INF-14407 - a recovery backup saved
// while an app sign-in's use was among its newest ten, restored on the same
// computer after a fold counted that use (a busy day of web searches),
// listed it twice: inside the counted line and again as recovered history.
// Rule: whatever this home counted, Use history lists each use once - an app
// sign-in use a counted line here counts is never listed as recovered, nor
// stored by the restore, and a recovered use this home holds neither whole
// nor counted stays listed, another computer's use dated inside the counted
// line's span included.
// Bounded check: three uses of one app sign-in on one day, this home's
// journal holding each not at all, whole, or on the counted line a real fold
// wrote; each carried not at all, by a restore an earlier build kept beside
// the journal, or by the restore being staged under its own request or under
// the name a backup made after a restore gives it: 1,728 cases on the real
// fold, restore and history.

/** Three app sign-in uses of one service on one day, as Web search makes them. */
const SEARCHES = [
  { request: "0d6e2f4a-1b3c-4d5e-8f70-a1b2c3d4e5f6", at: 1000 },
  { request: "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d", at: 2000 },
  { request: "9f8e7d6c-5b4a-4392-8180-7f6e5d4c3b2a", at: 3000 },
] as const;
const searchOf = (n: number) => SEARCHES[n] as (typeof SEARCHES)[number];
const SEARCH = {
  program: "Web search",
  secrets: ["exa-search-key"],
  reason: "Infinitary searches the web with Exa for a crewmate, as your Web search list allows.",
} as const;

/** The journal lines the owner writes for an app sign-in use that ran. */
function searchLines(n: number): JournalSnapshot["entries"] {
  const { request, at } = searchOf(n);
  return [
    {
      at,
      entry: {
        kind: "requested",
        request,
        intent: "sign-in:web-search",
        inputDigest: sha256(request),
        digest: sha256(`checked ${request}`),
        secrets: [...SEARCH.secrets],
        program: SEARCH.program,
        reason: SEARCH.reason,
        rule: "ask",
      },
    },
    { at, entry: { kind: "approved", request, method: "sign-in" } },
    { at, entry: { kind: "consumed", request } },
    { at, entry: { kind: "completed", request, exitCode: 0 } },
  ];
}

/** A search as a recovery backup carries it, under its own request or the name a restore gives it. */
function searchItem(n: number, carried: boolean): HistoryItem {
  const { request, at } = searchOf(n);
  return {
    request: carried ? `recovered:${KEPT}:${request}` : request,
    intent: "sign-in:web-search",
    program: SEARCH.program,
    secrets: [...SEARCH.secrets],
    reason: SEARCH.reason,
    requestedAt: at,
    state: "completed",
    exitCode: 0,
    signIn: true,
    ...(carried ? { recoveredFrom: "home-before-two-restores", recoveredAt: 500 } : {}),
  };
}

describe("recovered use history beside counted uses", () => {
  it("lists a use a counted line here counts only in the count, and keeps every other recovered use, whatever restores carried it", async () => {
    const root = await keys();
    type Held = "none" | "whole" | "counted";
    type Carried = "none" | "kept" | "asked" | "carried";
    const each = <T>(options: readonly T[]): T[][] =>
      options.flatMap((a) => options.flatMap((b) => options.map((c) => [a, b, c])));
    const helds = each<Held>(["none", "whole", "counted"]);
    const carrieds = each<Carried>(["none", "kept", "asked", "carried"]);
    const cases = helds.flatMap((held) => carrieds.map((carried) => ({ held, carried })));
    expect(cases).toHaveLength(27 * 64);

    // The counted line a real fold writes for each set of the searches, keyed by which.
    const folds = new Map<string, JournalSnapshot["entries"]>();
    for (const held of helds) {
      const counted = [0, 1, 2].filter((n) => held[n] === "counted");
      const key = counted.join();
      if (counted.length === 0 || folds.has(key)) continue;
      let clock = 0;
      const counting: Counting = { keep: 0, at: counted.length, day: () => "2026-12-16" };
      const folding = await UseJournal.open(
        scratchDir("secrets-counted-fold-"),
        root,
        () => clock,
        counting,
      );
      for (const n of counted)
        for (const { at, entry } of searchLines(n)) {
          clock = at;
          await folding.append(entry);
        }
      const lines = (await folding.snapshot()).entries;
      expect(lines.map(({ entry }) => entry.kind)).toEqual(["counted"]);
      folds.set(key, lines);
    }

    const run = async ({
      held,
      carried,
    }: {
      held: Held[];
      carried: Carried[];
    }): Promise<string | undefined> => {
      const dir = scratchDir("secrets-counted-recovered-");
      const counted = [0, 1, 2].filter((n) => held[n] === "counted");
      const entries = [
        ...(folds.get(counted.join()) ?? []),
        ...[0, 1, 2].filter((n) => held[n] === "whole").flatMap(searchLines),
      ].sort((a, b) => a.at - b.at);
      const kept = [0, 1, 2].filter((n) => carried[n] === "kept");
      const staged = [0, 1, 2].filter((n) => carried[n] === "asked" || carried[n] === "carried");
      await UseJournal.restore(
        dir,
        root,
        {
          entries,
          recovered:
            kept.length > 0
              ? [
                  {
                    id: KEPT,
                    home: "home-two-restores-ago",
                    at: 900,
                    uses: kept.map((n) => searchItem(n, false)),
                  },
                ]
              : [],
        },
        staged.length > 0
          ? {
              id: STAGED,
              home: "home-before-restore",
              at: 10_000,
              uses: staged.map((n) => searchItem(n, carried[n] === "carried")),
            }
          : undefined,
      );
      // Worked out from the rule: the counted line at its newest search, each
      // search held whole as this home's own, and each other search a restore
      // carried as the earliest copy, in date order.
      const expected: [string, number, string][] = [];
      if (counted.length > 0)
        expected.push(["counted", searchOf(counted.at(-1) as number).at, `${counted.length}`]);
      for (const n of [0, 1, 2]) {
        const { at } = searchOf(n);
        if (held[n] === "whole") expected.push([`search ${n}`, at, "own"]);
        else if (held[n] === "none" && carried[n] === "kept")
          expected.push([`search ${n}`, at, "kept"]);
        else if (held[n] === "none" && carried[n] !== "none")
          expected.push([`search ${n}`, at, "staged"]);
      }
      expected.sort((a, b) => a[1] - b[1]);
      const stagedAs = staged.filter((n) => held[n] === "none").map((n) => searchOf(n).request);

      const journal = await UseJournal.open(dir, root);
      const listed = journal.history().map((item): [string, number, string] => {
        if (item.counted) return ["counted", item.requestedAt, `${item.counted.uses}`];
        const n = SEARCHES.findIndex(({ request }) => item.request.endsWith(request));
        const copy = !item.recoveredFrom
          ? "own"
          : item.request.startsWith(`recovered:${KEPT}:`)
            ? "kept"
            : item.request.startsWith(`recovered:${STAGED}:`)
              ? "staged"
              : item.request;
        return [`search ${n}`, item.requestedAt, copy];
      });
      const stored = (await journal.snapshot()).recovered
        .filter((collection) => collection.id === STAGED)
        .flatMap((collection) =>
          collection.uses.map((use) => use.request.replace(`recovered:${KEPT}:`, "")),
        );
      return JSON.stringify([listed, stored]) === JSON.stringify([expected, stagedAs])
        ? undefined
        : `${JSON.stringify({ held, carried })} listed ${JSON.stringify(listed)} and stored ${JSON.stringify(stored)}, the rule lists ${JSON.stringify(expected)} and stores ${JSON.stringify(stagedAs)}`;
    };
    const wrong: string[] = [];
    for (let at = 0; at < cases.length; at += 4)
      for (const failed of await Promise.all(cases.slice(at, at + 4).map(run)))
        if (failed) wrong.push(failed);
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 300_000);

  it("a counted line names each use it counts, through a fold that adds uses to a line already written", async () => {
    // A line an earlier build wrote names none of its uses; one this build
    // adds uses to names those it added (docs/saved-data-compatibility.md).
    const root = await keys();
    let clock = 0;
    const counting: Counting = { keep: 0, at: 1, day: () => "2026-12-16" };
    const dir = scratchDir("secrets-counted-names-");
    const earlier: CountedEntry = {
      kind: "counted",
      program: SEARCH.program,
      secrets: [...SEARCH.secrets],
      reason: SEARCH.reason,
      day: "2026-12-16",
      first: 500,
      last: 600,
      state: "completed",
      states: { completed: 2 },
    };
    await UseJournal.restore(dir, root, { entries: [{ at: 600, entry: earlier }], recovered: [] });
    const journal = await UseJournal.open(dir, root, () => clock, counting);
    for (const n of [0, 1])
      for (const { at, entry } of searchLines(n)) {
        clock = at;
        await journal.append(entry);
      }
    const lines = (await journal.snapshot()).entries.map(({ entry }) => entry);
    expect(lines).toEqual([
      {
        ...earlier,
        last: 2000,
        states: { completed: 4 },
        requests: [SEARCHES[0].request, SEARCHES[1].request],
      },
    ]);
  });
});
