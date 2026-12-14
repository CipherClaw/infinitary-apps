import type { PlanPart } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import type { TaskRecord } from "../storage/taskRecords";
import { splitPlanDeclaration } from "./planChain";
import type { TaskService } from "./taskService";

/**
 * A plan's steps for the captain and its parts (docs/required-actions.md,
 * "A plan's steps"; docs/task-graph.md, "An approved plan's chain"): what a
 * plan card declared, kept on the plan as a change's required actions are
 * kept on the change. A change's wait for its merge; a plan's start only on
 * the first mate's start_plan, since whether the captain's choice approved
 * the plan, and what words sent with it change, is the first mate's reading.
 *
 * A step its crewmate marked `now` (`stepsNow`) waits for neither: it is filed
 * at once on any task's card without a merge, as the first mate's own steps
 * are (docs/required-actions.md, "A step the captain needs now"), and the
 * rows that hold it are returned so the caller shows their cards. The kept
 * declaration it passed through is put back as it stood, since only a later
 * card's declaration - a merge card's, or this plan's own below - may replace
 * it.
 */
export function keepPlanSteps(
  tasks: Pick<TaskService, "get" | "delivery" | "listWithRequirementFrom">,
  planId: string,
  shown: { id: string; offerId?: string } | undefined,
  {
    requiredActions: actions,
    planParts: parts,
    stepsNow,
  }: {
    requiredActions?: RequiredAction[];
    planParts?: PlanPart[];
    stepsNow?: readonly string[];
  },
): TaskRecord[] {
  if (!shown?.offerId) return [];
  const now = new Set(stepsNow ?? []);
  const filedNow = fileStepsNow(
    tasks,
    planId,
    { cardId: shown.id, offerId: shown.offerId },
    (actions ?? []).filter((step) => now.has(step.id)),
  );
  const later = actions?.filter((step) => !now.has(step.id));
  // Only an answer task's card keeps steps and parts, and never starts them here.
  if (tasks.get(planId)?.shape?.deliverable !== "answer") return filedNow;
  if (later !== undefined || parts !== undefined) {
    const declared = splitPlanDeclaration(parts ?? [], later ?? []);
    tasks.delivery.declareRequiredActions(planId, {
      cardId: shown.id,
      offerId: shown.offerId,
      actions: declared.actions,
      chain: declared.chain,
    });
    return filedNow;
  }
  // A revision of the card that declared the chain, now declaring none, takes
  // it back, so start_plan files only what the approved card showed.
  if (tasks.get(planId)?.delivery?.requiredActionOffer?.cardId === shown.id)
    tasks.delivery.recordPermissionRecords(planId, { requiredActionOffer: undefined });
  return filedNow;
}

/** Files steps now through the one activation a merged or approved declaration takes. */
function fileStepsNow(
  tasks: Pick<TaskService, "get" | "delivery" | "listWithRequirementFrom">,
  sourceId: string,
  offer: { cardId: string; offerId: string },
  steps: RequiredAction[],
): TaskRecord[] {
  if (!steps.length) return [];
  const kept = tasks.get(sourceId)?.delivery?.requiredActionOffer;
  tasks.delivery.declareRequiredActions(sourceId, { ...offer, actions: steps }, true);
  tasks.delivery.recordPermissionRecords(sourceId, { requiredActionOffer: kept });
  const ids = new Set(steps.map((step) => step.id));
  return tasks
    .listWithRequirementFrom(sourceId, [])
    .filter((row) =>
      row.delivery?.captainAction?.requirements.some(
        (requirement) =>
          requirement.source === sourceId &&
          requirement.offer === offer.offerId &&
          ids.has(requirement.action.id),
      ),
    );
}
