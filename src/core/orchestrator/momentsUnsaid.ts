import { isAnswerPart } from "@shared/planParts";
import { eventStartWait, waitingStep } from "../tasks/queueWait";
import { isSideEffectWait, isWorkWait } from "../tasks/sideEffectMoment";
import type { TaskService } from "../tasks/taskService";
import { keyOrId } from "../tasks/taskWriter";
import { momentsUnsaidWake } from "./startWakes";
import type { TypedWake } from "./wakes";

/**
 * What the first mate hears once after the update that asks every outside
 * action for its moment (docs/task-graph.md, "A side-effect task"): work
 * filed before it keeps its filing, so each open step and unstarted
 * side-effect task still waiting on unfinished work, or on an answer, with no
 * moment, each
 * step an open change's offer keeps for its merge with none, and each step a
 * plan kept for its approval that lists work with none, is named for
 * the first mate to set. Undefined when there is none; the wake's once-name
 * keeps it to one telling whatever later starts find.
 */
export function momentsUnsaid(
  tasks: Pick<TaskService, "listLive" | "graph" | "get" | "resolve" | "listWithRequirementFrom">,
): (TypedWake & { once: string }) | undefined {
  const steps = [];
  const sideEffects = [];
  const kept: string[] = [];
  // Live, not only open: a change still building keeps the offer its merge files.
  for (const task of tasks.listLive()) {
    const unsaid = !task.shape?.side_effect_moment && eventStartWait(task) === undefined;
    const waitsOnWork = () =>
      tasks.graph.waitingOn(task.id).some((wait) => isWorkWait(tasks.get(wait.id)));
    const action = task.delivery?.captainAction;
    if (action && waitingStep(task)) {
      const declared = action.requirements.some(
        (entry) => entry.action.waits_for || entry.action.moment || entry.action.at_merge,
      );
      if (unsaid && !declared && waitsOnWork()) steps.push(task);
      continue;
    }
    if (
      task.shape?.side_effect &&
      task.startedAt === null &&
      unsaid &&
      tasks.graph.waitingOn(task.id).some((wait) => isSideEffectWait(tasks.get(wait.id)))
    )
      sideEffects.push(task);
    const offer = task.delivery?.requiredActionOffer;
    if (!offer) continue;
    // A change's offer files at its merge; a plan's, kept for its approval,
    // files each step behind what it lists, so only a step listing work - a
    // part that ships a change, or a task that is work - waits on a merge.
    const plan = task.shape?.deliverable === "answer";
    if (plan && offer.chain?.filed) continue;
    const listsWork = (step: (typeof offer.actions)[number]) =>
      step.prerequisites.some((on) => {
        const part = offer.chain?.parts.find((one) => one.id === on);
        if (part) return !isAnswerPart(part);
        if (offer.actions.some((one) => one.id === on)) return false;
        return isWorkWait(tasks.resolve(on));
      });
    // A step already filed is its own task, read above.
    const filed = new Set(
      tasks
        .listWithRequirementFrom(task.id, [])
        .flatMap((row) => row.delivery?.captainAction?.requirements ?? [])
        .filter((entry) => entry.source === task.id && entry.offer === offer.offerId)
        .map((entry) => entry.action.id),
    );
    for (const step of offer.actions)
      if (
        !filed.has(step.id) &&
        !step.waits_for &&
        !step.moment &&
        !step.at_merge &&
        (!plan || listsWork(step))
      )
        kept.push(`${keyOrId(task)} ${step.id}`);
  }
  if (!steps.length && !sideEffects.length && !kept.length) return undefined;
  return momentsUnsaidWake(steps, sideEffects, kept);
}
