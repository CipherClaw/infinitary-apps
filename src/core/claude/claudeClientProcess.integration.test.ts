import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { belowTaskScore } from "../../../tests/helpers/belowTaskScore";
import { TASK_OOM_SCORE_ADJ } from "../taskPrograms";
import { claudeClientSpawn } from "./claudeClientProcess";

/** What a client started through the hook printed, once it exits. */
async function printed(owner: string | undefined): Promise<string> {
  const spawnClient = claudeClientSpawn(owner === undefined ? {} : { owner });
  const child = spawnClient({
    command: "cat",
    args: ["/proc/self/oom_score_adj"],
    cwd: "/tmp",
    env: process.env,
    signal: new AbortController().signal,
  });
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (data: string) => {
    out += data;
  });
  await new Promise((resolve) => child.stdout.once("end", resolve));
  return out.trim();
}

// #480: on Linux a coding Claude client, which runs a task's commands, is a task's program
// that the kernel's out-of-memory killer stops before the app; the first mate's own client
// has no task owner and keeps the app's score.
describe.runIf(process.platform === "linux")(
  "a Claude client's out-of-memory score on Linux",
  () => {
    beforeAll(belowTaskScore);

    it("starts a task's client at the task score, and the first mate's at the app's own", async () => {
      expect(await printed("task-1")).toBe(String(TASK_OOM_SCORE_ADJ));
      expect(await printed(undefined)).toBe(
        readFileSync("/proc/self/oom_score_adj", "utf8").trim(),
      );
    });
  },
);
