import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { belowTaskScore } from "../../tests/helpers/belowTaskScore";
import { asTaskProgram, TASK_OOM_SCORE_ADJ } from "./taskPrograms";

// #480 (INF-11789's plan, part 1): on Linux every program the app starts for a task starts
// with a higher out-of-memory score than the app, so the kernel's killer stops it first.
const linux = process.platform === "linux";
const ownScore = () => Number(readFileSync("/proc/self/oom_score_adj", "utf8"));

describe("asTaskProgram", () => {
  beforeAll(() => {
    if (linux) belowTaskScore();
  });

  it("leaves the command alone on a Mac and on Windows", () => {
    for (const platform of ["darwin", "win32"] as const) {
      expect(asTaskProgram("pnpm", ["install", "--frozen-lockfile"], platform)).toEqual({
        file: "pnpm",
        args: ["install", "--frozen-lockfile"],
      });
    }
  });

  it.runIf(linux)("starts the program at the task score, above the app's own", () => {
    expect(ownScore()).toBeLessThan(TASK_OOM_SCORE_ADJ);
    const command = asTaskProgram("cat", ["/proc/self/oom_score_adj"]);
    const run = spawnSync(command.file, command.args, { encoding: "utf8" });
    expect(run.stdout.trim()).toBe("500");
    expect(run.status).toBe(0);
  });

  it.runIf(linux)("keeps a score that is already higher", () => {
    const command = asTaskProgram("cat", ["/proc/self/oom_score_adj"]);
    // Raising one's own score needs no privilege, so the parent here starts at 700 itself.
    const run = spawnSync(
      "/bin/sh",
      [
        "-c",
        'echo 700 > /proc/self/oom_score_adj && exec "$@"',
        "sh",
        command.file,
        ...command.args,
      ],
      { encoding: "utf8" },
    );
    expect(run.stdout.trim()).toBe("700");
  });

  it.runIf(linux)("passes the program its arguments, output and exit status word for word", () => {
    const words = ["two words", `it's "quoted"`, "$HOME", "*", ""];
    const command = asTaskProgram("/bin/sh", ["-c", 'printf "%s|" "$@"; exit 3', "sh", ...words]);
    const run = spawnSync(command.file, command.args, { encoding: "utf8" });
    expect(run.stdout).toBe(`two words|it's "quoted"|$HOME|*||`);
    expect(run.status).toBe(3);
    const missing = asTaskProgram("infinitary-no-such-program", []);
    expect(spawnSync(missing.file, missing.args, { stdio: "ignore" }).status).toBe(127);
  });

  it.runIf(linux)(
    "execs the program in place, so its pid and signals are the program's own",
    async () => {
      const command = asTaskProgram("/bin/sleep", ["30"]);
      const child = spawn(command.file, command.args, { stdio: "ignore" });
      try {
        await expect
          .poll(() => readFileSync(`/proc/${child.pid}/comm`, "utf8").trim(), { timeout: 3_000 })
          .toBe("sleep");
      } finally {
        child.kill("SIGTERM");
      }
      const signal = await new Promise((resolve) => child.on("exit", (_code, sig) => resolve(sig)));
      expect(signal).toBe("SIGTERM");
    },
  );
});
