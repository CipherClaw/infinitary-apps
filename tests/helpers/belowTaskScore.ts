import { readFileSync, writeFileSync } from "node:fs";
import { TASK_OOM_SCORE_ADJ } from "../../src/core/taskPrograms";

const OWN_SCORE = "/proc/self/oom_score_adj";

/**
 * On Linux, lowers this test process's own out-of-memory score below a task
 * program's, so a case reading a started program's score sees what the seam
 * set rather than a score the program inherited. GitHub's runner starts every
 * step at 500 (actions/runner's ProcessInvoker), the task score itself, where
 * every such case would pass with the seam broken. An unprivileged process may
 * lower its score only down to the floor it inherited, so each lower value is
 * tried in turn, and none taking throws.
 */
export function belowTaskScore(): void {
  if (Number(readFileSync(OWN_SCORE, "utf8")) < TASK_OOM_SCORE_ADJ) return;
  for (const score of [0, 100, 200, 300, 400, TASK_OOM_SCORE_ADJ - 1]) {
    try {
      writeFileSync(OWN_SCORE, String(score));
      return;
    } catch {
      // Below the inherited floor: try the next value up.
    }
  }
  throw new Error(
    `This test process cannot lower its out-of-memory score below ${TASK_OOM_SCORE_ADJ}.`,
  );
}
