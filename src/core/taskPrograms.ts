import { hostPlatform } from "./platform";

/**
 * Every program the app starts for a task - a crewmate's shell commands,
 * a coding Claude client, an Antigravity crewmate's program, a hook, a
 * task page's start - goes through `asTaskProgram`, so the system treats
 * it as the crew's rather than the app's.
 *
 * On Linux, when memory and swap run out, the kernel's out-of-memory
 * killer stops the process with the highest score. A task program starts
 * at `TASK_OOM_SCORE_ADJ`, above the app's own processes and the
 * desktop's, so a runaway task program is the one stopped (#480). Raising a
 * process's own score needs no privilege and no systemd, so a container
 * and WSL get it too. A child inherits the score at fork, and Node can
 * set nothing between fork and exec, so `/bin/sh` raises its own score,
 * then execs the program in its place: the pid, signals, exit status and
 * output stay the program's own. A score already higher is kept, and a
 * `/proc` that refuses the write (a read-only one in some containers)
 * leaves the program at the score it inherited; neither stops the start.
 * A program missing from the system then exits 127 rather than failing
 * the spawn.
 *
 * A Mac and Windows have no such killer: the command comes back unchanged.
 */

export const TASK_OOM_SCORE_ADJ = 500;

// i18n-exempt: a shell line the app runs, never shown to a person.
const RAISE_THEN_EXEC = `{ read -r s < /proc/self/oom_score_adj && [ "$s" -lt ${TASK_OOM_SCORE_ADJ} ] && echo ${TASK_OOM_SCORE_ADJ} > /proc/self/oom_score_adj; } 2>/dev/null; exec "$@"`;

export function asTaskProgram(
  file: string,
  args: readonly string[],
  platform: NodeJS.Platform = hostPlatform(),
): { file: string; args: string[] } {
  if (platform === "linux") {
    return { file: "/bin/sh", args: ["-c", RAISE_THEN_EXEC, "sh", file, ...args] };
  }
  return { file, args: [...args] };
}
