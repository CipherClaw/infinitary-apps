import { eventStartWait, waitingStep } from "../tasks/queueWait";
import { isWorkWait } from "../tasks/sideEffectMoment";
import type { TaskService } from "../tasks/taskService";
import { keyOrId } from "../tasks/taskWriter";
import { momentsUnsaidWake } from "./startWakes";
import type { TypedWake } from "./wakes";

/**
 * What the first mate hears once after the update that asks every outside
 * action for its moment (docs/task-graph.md, "A side-effect task"): work
 * filed before it keeps its filing, so each open step and unstarted
 * side-effect task still waiting on unfinished work with no moment, and each
 * step an open change's offer keeps for its merge with none, is named for
 * the first mate to set. Undefined when there is none; the wake's once-name
 * keeps it to one telling whatever later starts find.
 */
export function momentsUnsaid(
  tasks: Pick<TaskService, "listLive" | "graph" | "get">,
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
    if (task.shape?.side_effect && task.startedAt === null && unsaid && waitsOnWork())
      sideEffects.push(task);
    const offer = task.delivery?.requiredActionOffer;
    if (offer && task.shape?.deliverable !== "answer")
      for (const step of offer.actions)
        if (!step.waits_for && !step.moment && !step.at_merge)
          kept.push(`${keyOrId(task)} ${step.id}`);
  }
  if (!steps.length && !sideEffects.length && !kept.length) return undefined;
  return momentsUnsaidWake(steps, sideEffects, kept);
}
