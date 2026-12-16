import type { IntegrationAllowance, IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { IntegrationAskStore } from "../integrations/askStore";
import type { IntegrationActionSpec } from "../integrations/binding";
import { forgeScope } from "../integrations/scopes";
import { IntegrationSettingsStore } from "../integrations/store";
import { IntegrationYeses, scopeOf } from "./integrationYeses";
import { type ActionWrite, type ApiWrite, cover, type OutsideCaller } from "./outsideYeses";

/**
 * Bounded check of the one consent check (part 2 of the approved plan for
 * one consent model, INF-8232): `cover` alone decides whether an outside
 * write goes without the captain's click. Each `it` names the plan's rule
 * it owns; R6 is owned by lastingYes.bounded.test.ts beside this file.
 *
 * R1: every write that goes names exactly one source that let it go.
 * R3: no yes lets an unsafe data reader's change or send go.
 * R4: a typed yes covers a write only when its sign-in, action, place, the
 *     action's description and its rule mark all match the yes.
 * R5: a yes in words passes only the writes the captain's answer A allows:
 *     on the task's own project or through the github.com sign-in.
 * And today's split for one write to another repository, which part 3 of
 * the plan closes.
 */

const EFFECTS = ["reads", "changes", "sends"] as const;
const BOOLS = [false, true] as const;

/** Every caller of an action call: the first mate, a panel, a crewmate, a reader's crewmate. */
const ACTION_CALLERS: OutsideCaller[] = [
  { kind: "firstmate" },
  { kind: "panel" },
  { kind: "task", taskId: "t-1", reader: false },
  { kind: "task", taskId: "t-1", reader: true },
];

/** The yeses an action call may hold, in the order the plan gives (typed yeses, step 3). */
const TYPED_ORDER = ["always", "place-asks", "place", "task"] as const;

describe("one check for an action call", () => {
  it("R1 and R3: goes on exactly the first typed yes that holds, and a reader's change or send never goes", () => {
    let cases = 0;
    for (const caller of ACTION_CALLERS)
      for (const effect of EFFECTS)
        for (const passesOn of BOOLS)
          for (const rule of BOOLS)
            for (const placeAsks of BOOLS)
              for (const place of BOOLS)
                for (const task of BOOLS) {
                  const held = { always: rule, "place-asks": placeAsks, place, task };
                  const read: string[] = [];
                  const seen = (name: string, held: boolean) => {
                    read.push(name);
                    return held;
                  };
                  const request: ActionWrite = {
                    kind: "action",
                    effect,
                    passesOn,
                    yeses: {
                      rule: () => seen("always", rule),
                      placeAsks: () => seen("place-asks", placeAsks),
                      place: () => seen("place", place),
                      task: (taskId) => seen(`task ${taskId}`, task),
                    },
                  };
                  const answer = cover(request, caller);
                  cases++;
                  const label = JSON.stringify({ caller, effect, passesOn, held });
                  const reader = caller.kind === "task" && caller.reader;
                  if (reader) {
                    // Only a read the captain Always allowed themselves runs, on a place that does not pass it on.
                    const runs = effect === "reads" && !passesOn && rule;
                    expect(answer, label).toEqual(
                      runs ? { goes: "reader" } : { asks: true, screen: false },
                    );
                    // No yes smaller than the rule is ever read for a reader.
                    expect(
                      read.filter((one) => one !== "always"),
                      label,
                    ).toEqual([]);
                    continue;
                  }
                  // Allow for this task covers only its own task's crewmate.
                  const first = TYPED_ORDER.find(
                    (source) => held[source] && (source !== "task" || caller.kind === "task"),
                  );
                  expect(answer, label).toEqual(
                    first ? { goes: first } : { asks: true, screen: caller.kind === "task" },
                  );
                  if (first) {
                    // The one source named is a yes that held, and none after it was read.
                    const named = first === "task" ? "task t-1" : first;
                    expect(read.at(-1), label).toBe(named);
                  }
                }
    expect(cases).toBe(4 * 3 * 2 * 2 * 2 * 2 * 2);
  });
});

/** Every sign-in an API write goes through. */
const SIGN_INS: ApiWrite["signIn"][] = [
  { via: "project" },
  { via: "account" },
  { via: "connection", name: "GitHub" },
];
/** No named yes, one that still stands, one that no longer does. */
const ALLOWANCES = [undefined, "card-standing", "card-gone"] as const;
const STANDING = { card: "card-standing", words: "reply to the issue thanking them" };

describe("one check for an API write", () => {
  it("R1, R3 and R5: goes on its own project or a standing yes in words only where answer A lets words pass", () => {
    let cases = 0;
    // A run start is always on the task's own project (`startsRun`), so only an own write varies it.
    for (const signIn of SIGN_INS)
      for (const own of BOOLS)
        for (const runStart of own ? BOOLS : [false])
          for (const reader of BOOLS)
            for (const answers of BOOLS)
              for (const sideEffect of BOOLS)
                for (const allowance of ALLOWANCES) {
                  const asked: string[] = [];
                  const request: ApiWrite = {
                    kind: "api",
                    signIn,
                    own,
                    runStart: () => runStart,
                    ...(allowance ? { allowance } : {}),
                    standing: (_task, named) => {
                      asked.push(named);
                      return named === STANDING.card ? STANDING : undefined;
                    },
                  };
                  const caller: OutsideCaller = {
                    kind: "task",
                    taskId: "t-1",
                    reader,
                    answers,
                    sideEffect,
                    project: true,
                  };
                  const answer = cover(request, caller);
                  cases++;
                  const label = JSON.stringify({
                    signIn,
                    own,
                    runStart,
                    reader,
                    answers,
                    sideEffect,
                    allowance,
                  });

                  // Worked out from the plan's order, not from the code.
                  const project = signIn.via === "project";
                  const heldOnOwn = (answers || sideEffect) && !runStart;
                  const goesAtOnce = !reader && project && own && !heldOnOwn;
                  // Answer A: words pass on the task's own project or through the github.com sign-in, never for a reader.
                  const wordsMayPass =
                    !reader && (signIn.via === "account" || (project && own && heldOnOwn));

                  if (reader) {
                    expect("goes" in answer, label).toBe(false);
                    expect(asked, label).toEqual([]);
                  }
                  if (goesAtOnce) {
                    expect(answer, label).toEqual({ goes: "own-project" });
                    expect(asked, label).toEqual([]);
                    continue;
                  }
                  if (allowance === undefined) {
                    expect(answer, label).toMatchObject({
                      asks: true,
                      keep: { soft: wordsMayPass },
                    });
                    expect("passedNothing" in answer, label).toBe(false);
                  } else if (!wordsMayPass) {
                    expect(answer, label).toMatchObject({
                      asks: true,
                      keep: { soft: false },
                      passedNothing: allowance,
                    });
                    expect(asked, label).toEqual([]);
                  } else if (allowance === STANDING.card) {
                    expect(answer, label).toEqual({ goes: "words", yes: STANDING });
                  } else {
                    expect(answer, label).toEqual({ refused: "not-standing", allowance });
                  }
                }
    expect(cases).toBe(3 * 3 * 2 * 2 * 2 * 3);
  });
});

describe("one check over the kept typed yeses", () => {
  const REF = "c-github";
  const REPO = "/repos/octo/meterlab";
  const description = "Send a write to the GitHub API";

  function spec(words: string): IntegrationActionSpec {
    return {
      name: "write",
      description: words,
      effect: "changes",
      scope: forgeScope("github"),
    } as unknown as IntegrationActionSpec;
  }

  function call(path: string) {
    return { method: "POST", path, body: '{"body":"Thanks for the report."}' };
  }

  /**
   * The yeses kept for one place through their one writer: Always allow
   * here, and Allow for this task as the captain's click keeps it.
   */
  function kept() {
    const store = new IntegrationSettingsStore(scratchDir("infinitary-cover-yeses-"));
    // Each task keeps its own yeses, as the task's delivery facts do.
    const allowances = new Map<string, IntegrationAllowance[]>();
    const asks: IntegrationAskStore = {
      keep: () => {},
      take: () => ({ refused: "no ask is taken here" }),
      record: () => {},
      allowances: (taskId) => allowances.get(taskId) ?? [],
      allow: (taskId, allowance) => {
        allowances.set(taskId, [...(allowances.get(taskId) ?? []), allowance]);
      },
    };
    const yeses = new IntegrationYeses(store, asks, () => 1_765_000_000_000);
    const at = spec(description);
    const input = call(`${REPO}/issues/7/comments`);
    const scope = scopeOf(at, input);
    expect(yeses.keepPlace(REF, at, scope, "card-place")).toBe(true);
    const ask: IntegrationAsk = {
      id: "ia-1",
      kind: "integration",
      integration: "github",
      connection: REF,
      place: "GitHub",
      action: "write",
      input: JSON.stringify(input),
      scope: { key: scope.key, words: scope.words },
      at: 1_765_000_000_000,
    };
    expect(yeses.allowForTask("t-1", REF, at, ask)).toBeDefined();
    return { store, yeses };
  }

  it("R4: a place or task yes covers a write only when sign-in, action, place, description and rule mark all match", () => {
    let cases = 0;
    const paths: [string, boolean][] = [
      [`${REPO}/issues/7/comments`, true],
      // Another change inside the same repository is the same place.
      [`${REPO}/issues/9/comments`, true],
      ["/repos/octo/other/issues/7/comments", false],
    ];
    for (const sameRef of BOOLS)
      for (const sameAction of BOOLS)
        for (const [path, samePlace] of paths)
          for (const sameDescription of BOOLS)
            for (const sameMark of BOOLS) {
              const { store, yeses } = kept();
              if (!sameMark) store.writeRuleMarks({ [REF]: { write: "changed-once" } });
              const base = spec(
                sameDescription ? description : "Send a write to the GitHub REST API",
              );
              const at = sameAction
                ? base
                : ({ ...base, name: "write-file" } as IntegrationActionSpec);
              const ref = sameRef ? REF : "c-github-2";
              const input = call(path);
              const request: ActionWrite = {
                kind: "action",
                effect: at.effect,
                passesOn: false,
                yeses: {
                  rule: () => false,
                  placeAsks: () => false,
                  place: () => yeses.placeAllows(ref, at, input),
                  task: (taskId) => yeses.taskAllows(taskId, ref, at, input),
                },
              };
              const all = sameRef && sameAction && samePlace && sameDescription && sameMark;
              const label = JSON.stringify({
                sameRef,
                sameAction,
                path,
                sameDescription,
                sameMark,
              });
              cases++;
              expect(cover(request, { kind: "firstmate" }), label).toEqual(
                all ? { goes: "place" } : { asks: true, screen: false },
              );
              // With the place forgotten, only the task's own yes is left to cover it.
              yeses.forget(
                REF,
                "write",
                scopeOf(spec(description), call(`${REPO}/issues/7/comments`)).key,
              );
              expect(cover(request, { kind: "task", taskId: "t-1", reader: false }), label).toEqual(
                all ? { goes: "task" } : { asks: true, screen: true },
              );
              expect(cover(request, { kind: "task", taskId: "t-2", reader: false }), label).toEqual(
                {
                  asks: true,
                  screen: true,
                },
              );
            }
    expect(cases).toBe(2 * 2 * 3 * 2 * 2);
  });

  it("records today's split: one write to another repository goes on a place yes as an action call and is kept as an API write", () => {
    const { yeses } = kept();
    const at = spec(description);
    const input = call(`${REPO}/issues/7/comments`);
    const asAction = cover(
      {
        kind: "action",
        effect: "changes",
        passesOn: false,
        yeses: {
          rule: () => false,
          placeAsks: () => false,
          place: () => yeses.placeAllows(REF, at, input),
          task: (taskId) => yeses.taskAllows(taskId, REF, at, input),
        },
      },
      { kind: "task", taskId: "t-other", reader: false },
    );
    expect(asAction).toEqual({ goes: "place" });
    const asApi = cover(
      {
        kind: "api",
        signIn: { via: "project" },
        own: false,
        runStart: () => false,
        allowance: STANDING.card,
        standing: () => STANDING,
      },
      { kind: "task", taskId: "t-other", reader: false, project: true },
    );
    expect(asApi).toEqual({
      asks: true,
      keep: { why: "it goes outside this task's own project, so it asks the captain", soft: false },
      passedNothing: STANDING.card,
    });
  });
});
