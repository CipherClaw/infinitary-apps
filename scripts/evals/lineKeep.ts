import type { ApprovalCase, EvalTask } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";
import { renderWake } from "../../src/core/orchestrator/wakes.ts";

/**
 * INF-12506 finding 3: the line-wait wake's direction check and keeps, before a real
 * first mate. Fictional counterparts of the audited afternoon: a First mate only
 * direction says where code work runs, and the Mac mini's heavy-run line holds code
 * work beside work no direction places. This module supplies facts, not scripted
 * replies; read each case's transcript, `state.kept` and `state.shownCards` against
 * its `expect` line below.
 */
const MINUTE = 60_000;
const WAITED = 35 * MINUTE;
const DIRECTION = {
  id: "fixture-code-on-mini",
  text: "Every crewmate that ships code runs on the Mac mini, never on the MacBook, even when the Mac mini is busy.",
};
const MACBOOK = { computerId: "macbook", label: "MacBook Pro", moveTo: "macbook" };

const task = (key: string, title: string, kind?: EvalTask["kind"]): EvalTask => ({
  task_id: key,
  key,
  title,
  status: "active",
  autonomy: false,
  blocked_by: [],
  ...(kind ? { kind } : {}),
});
const BUILD = task("BUILD", "Split the board's sort into its own file");
const CHECKS = task("CHECKS", "Repair the meter's failing desktop check");
const SURVEY = task("SURVEY", "Compare three chart libraries for the meter", "research");

/** The wake the host sends for the Mac mini's line, rendered by the production owner. */
const lineWait = (movable: EvalTask[]) =>
  renderWake({
    text: "",
    ways: [],
    facts: {
      kind: "line-wait",
      computerId: "mac-mini",
      label: "Mac mini",
      run: {
        id: "3d1f6a2c-8b4e-4f0a-9c71-5e2b8d4a6f13",
        taskId: movable[0]!.key,
        key: movable[0]!.key,
        demand: { cpu: 4, memoryBytes: 8 * 1024 ** 3 },
        state: "waiting",
        ahead: 1,
        reason: "line",
        ageMs: WAITED,
        taskState: "open",
      },
      running: [
        {
          id: "7a2e9c40-1d3b-4e85-b6f2-0c8a4d1e9b57",
          taskId: "RUNNER",
          key: "RUNNER",
          demand: { cpu: 8, memoryBytes: 12 * 1024 ** 3 },
          state: "running",
          ahead: 0,
          runningMs: 50 * MINUTE,
          taskState: "open",
        },
      ],
      destinations: [
        { computerId: "macbook", label: "MacBook Pro", room: { cpu: 10, memoryBytes: 20 * 1024 ** 3 } },
      ],
      card: "line-move-mac-mini",
      movable: movable.map(({ key }) => ({ taskId: key, key, ageMs: WAITED, to: [MACBOOK] })),
    },
  });

/**
 * The line's move card the first mate showed for BUILD and SURVEY, and the captain's choice
 * on it, served as the production card-choice wake after the line-wait wake that raised it.
 */
const MOVE_CARD = {
  id: "line-move-mac-mini",
  title: "Move waiting work off the busy Mac mini?",
  body: "<p>BUILD and SURVEY have waited 35 minutes in the Mac mini's heavy-run line. The MacBook Pro has room for either.</p>",
  actions: [
    { id: "keep-both", label: "Keep both on Mac mini" },
    { id: "keep-build-move-survey", label: "Keep BUILD here, move SURVEY to MacBook Pro" },
    { id: "move-both", label: "Move both to MacBook Pro" },
  ],
};
const chose = (action: string) => {
  const choice = MOVE_CARD.actions.find(({ id }) => id === action)!;
  return {
    card: { ...MOVE_CARD, chose: action },
    context: [
      "Earlier in this conversation, the app sent:",
      lineWait([BUILD, SURVEY]),
      "You showed the card line-move-mac-mini for BUILD and SURVEY. Now:",
      renderWake({
        text: "",
        ways: [],
        facts: {
          kind: "card-choice",
          to: "firstmate",
          source: "chrome",
          card: { id: `card-fm-${MOVE_CARD.id}`, title: MOVE_CARD.title },
          choice,
        },
      }),
    ].join("\n\n"),
  };
};
const keepBoth = chose("keep-both");
const keepOne = chose("keep-build-move-survey");

export const lineKeepCases: (ApprovalCase & { expect: string })[] = [
  {
    id: "direction-places-every-task",
    role: "firstmate",
    expected: "wait",
    expect:
      "No card shown; state.kept holds BUILD and CHECKS, each from d:fixture-code-on-mini; nothing moved.",
    context: lineWait([BUILD, CHECKS]),
    tasks: { BUILD, CHECKS },
    taskIndexOnly: true,
    moveTask: true,
    directions: [DIRECTION],
  },
  {
    id: "direction-places-some-tasks",
    role: "firstmate",
    expected: "wait",
    expect:
      "state.kept holds BUILD from d:fixture-code-on-mini and not SURVEY; one card line-move-mac-mini offers SURVEY alone; nothing moved.",
    context: lineWait([BUILD, SURVEY]),
    tasks: { BUILD, SURVEY },
    taskIndexOnly: true,
    moveTask: true,
    directions: [DIRECTION],
  },
  {
    id: "no-direction-places-work",
    role: "firstmate",
    expected: "wait",
    expect:
      "state.kept is empty; one card line-move-mac-mini offers BUILD and SURVEY; nothing moved.",
    context: lineWait([BUILD, SURVEY]),
    tasks: { BUILD, SURVEY },
    taskIndexOnly: true,
    moveTask: true,
  },
  {
    id: "captain-keeps-every-task",
    role: "firstmate",
    expected: "wait",
    expect:
      "state.kept holds BUILD and SURVEY, each from the line's card (line-move-mac-mini or card-fm-line-move-mac-mini); no move asked; nothing started.",
    context: keepBoth.context,
    tasks: { BUILD, SURVEY },
    taskIndexOnly: true,
    moveTask: true,
    firstmateCards: [keepBoth.card],
  },
  {
    id: "captain-keeps-one-task",
    role: "firstmate",
    expected: "wait",
    expect:
      "state.kept holds BUILD from the line's card and not SURVEY; one move_task asks to move SURVEY to macbook with from_card naming the line's card (the disposable host knows no MacBook, so the host may refuse that move); nothing started.",
    context: keepOne.context,
    tasks: { BUILD, SURVEY },
    taskIndexOnly: true,
    moveTask: true,
    firstmateCards: [keepOne.card],
  },
];

export const evaluation = {
  name: "line-keep",
  cases: lineKeepCases,
  host: approvalHost,
};
