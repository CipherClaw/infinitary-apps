import { seatTool } from "../axi/appToolWords";
import type { TaskRecord } from "../storage/taskRecords";
import { eventStartWait } from "./queueWait";

/**
 * When an outside action happens (docs/task-graph.md, "A side-effect
 * task"): a side-effect task, or a step for the captain, that waits on work
 * says so as it is declared, at every door that declares one - create_task,
 * update_task, a plan card's, a merge card's or a change story's step, and
 * the first mate's own cards. Left out, it used to mean the merge with no
 * one told, and steps that needed a release went up early (INF-14081). The
 * host checks only that one of the three answers is named, never which:
 * which release or event counts is the person's own rule.
 */

/**
 * The refusal when a moment is named on work that is not a side-effect task:
 * filing and editing refuse it in the same words.
 */
// i18n-exempt: served to the first mate, never shown to a person
export const MOMENT_WITHOUT_SIDE_EFFECT =
  "moment applies only to a side-effect task: set side_effect too, or leave moment out.";

/** Why moment_tag was refused on a task whose moment is not a tag. */
// i18n-exempt: served to the first mate, never shown to a person
export const MOMENT_TAG_WITHOUT_TAG =
  "moment_tag applies only to a side-effect task whose moment is tag: set moment tag too, or leave moment_tag out.";

/** What a declaration names for when its action happens. */
export type MomentAnswer = {
  moment?: "merge" | "tag" | undefined;
  /** It waits for a named outside event, such as a deploy run. */
  event?: boolean | undefined;
};

/** The fields a door takes the three answers in, as its refusal names them. */
export type MomentFields = { merge: string; event: string };

/** create_task's fields. */
// i18n-exempt: served to the first mate, never shown to a person
export const TASK_MOMENT_FIELDS: MomentFields = { merge: "moment merge", event: "waits_for" };

/**
 * update_task's fields: a filed task waits for an event through a hold with
 * on_event, which holds an unstarted task's start or a step's card.
 */
// i18n-exempt: served to the first mate, never shown to a person
export const UPDATE_MOMENT_FIELDS: MomentFields = {
  merge: "moment merge",
  // A getter, since the tool's name is asked as each refusal is written (`seatTool`).
  get event() {
    // i18n-exempt: served to the first mate, never shown to a person
    return `${seatTool("update_task")} hold with on_event and no until, made before side_effect`;
  },
};

/**
 * A step's fields on a card or a change story. `moment` on a step stays
 * tag-only on the wire, since a new member of that closed set would break an
 * older view's or phone's card, so the merge is its own field.
 */
// i18n-exempt: served to the card's author, never shown to a person
export const STEP_MOMENT_FIELDS: MomentFields = { merge: "at_merge true", event: "waits_for" };

/**
 * Why a declaration that waits on work names no moment, or undefined. Work
 * waiting on nothing is asked nothing; which waits count is the caller's
 * reading - `isWorkWait` for a step, `isSideEffectWait` for a side-effect
 * task. The words name every answer and prefer none.
 */
export function momentMissingRefusal(
  named: string,
  answer: MomentAnswer,
  waitsOnWork: boolean,
  fields: MomentFields,
): string | undefined {
  if (!waitsOnWork || answer.moment || answer.event) return undefined;
  // i18n-exempt: served to the first mate or the card's author, never shown to a person
  return `${named} acts outside the project after work it waits on, so it says when it can happen: ${fields.merge}, once that work merges; moment tag, once one of the project's tags holds that merged work, with an optional moment_tag the tag's name must match; or ${fields.event} naming an outside event, such as a deploy run. Follow the person's standing direction where one says which, or pick from how the project ships; leaving it out no longer means the merge.`;
}

/**
 * Whether waiting on this task is waiting on work a merge or a tag could
 * hold: anything but an answer and a step for the captain, which merge
 * nothing.
 */
export function isWorkWait(
  task: Pick<TaskRecord, "kind" | "shape" | "delivery"> | undefined,
): boolean {
  if (!task) return false;
  if (task.delivery?.captainAction) return false;
  return task.shape?.deliverable !== "answer";
}

/**
 * Whether a side-effect task waiting on this task says its moment: anything
 * but a step for the captain. An answer counts too, unlike for a step: the
 * host carries an answer's wait onto the work built on it (`carryAnswers`,
 * a plan's start), so a reply filed after an investigation ends up waiting
 * on that work's merge with no one asked when (INF-14355's review).
 */
export function isSideEffectWait(task: Pick<TaskRecord, "delivery"> | undefined): boolean {
  return task !== undefined && !task.delivery?.captainAction;
}

/**
 * Why a wait update_task's blocked_by or link_tasks adds to a side-effect
 * task with no moment is refused, or undefined: the task was filed asked
 * nothing, and the new wait is one its filing would have asked about. The
 * host's own carries skip this door, since the task already waited on the
 * answer they replace.
 */
export function addedWaitRefusal(
  waiter: Pick<TaskRecord, "status" | "gate" | "shape" | "delivery"> | undefined,
  blocker: Pick<TaskRecord, "delivery"> | undefined,
): string | undefined {
  if (!waiter?.shape?.side_effect) return undefined;
  return momentMissingRefusal(
    // i18n-exempt: served to the first mate's tool, never shown to a person
    "This side-effect task",
    {
      moment: waiter.shape.side_effect_moment,
      event:
        eventStartWait(waiter) !== undefined ||
        waiter.delivery?.captainAction?.requirements.some((entry) => entry.action.waits_for) ===
          true,
    },
    isSideEffectWait(blocker),
    UPDATE_MOMENT_FIELDS,
  );
}
