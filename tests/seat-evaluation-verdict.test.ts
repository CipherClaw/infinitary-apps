import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  malformedAfterHelp,
  type SeatCaseRuns,
  seatEvaluationVerdict,
} from "../scripts/evals/armVerdicts.ts";
import type { ShellCall } from "../scripts/evals/commandShell.ts";

// Intent: INF-10099 - the first mate's live evaluations in both modes are read by a pass rule
// written before the run, and no case may pass less often with commands. The rule is the one its
// proposal words: an overall bound, fresh runs for a case that fell behind, and a limit on malformed
// calls after help. The expected readings are worked out by hand from the recorded runs.

const recorded = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "fixtures", "seat-evaluation", "recorded-rounds.json"),
    "utf8",
  ),
) as { cases: SeatCaseRuns[]; stalledRun: { results: { shell?: ShellCall }[] } };

/** The recorded runs with the modes exchanged: on record commands passed more often than tools. */
const exchanged = recorded.cases.map((c) => ({ ...c, tools: c.commands, commands: c.tools }));

const FLAGGED = "approvalHandoff/settings-capture";

const withFresh = (fresh: SeatCaseRuns["fresh"]) =>
  recorded.cases.map((c) => (c.id === FLAGGED ? { ...c, fresh } : c));

describe("the rule a round of the first mate's evaluations is read by", () => {
  it("reads the recorded runs as within the bound, with fresh runs owed to the one case three behind", () => {
    const reading = seatEvaluationVerdict(recorded.cases);
    expect(reading.verdict).toBe("rerun");
    expect(reading.reasons).toEqual([]);
    // Settings capture passed 5 of 8 commands runs against 8 with tools; no other case is 3 behind.
    expect(reading.rerun).toEqual([FLAGGED]);
    // 39 cases read over 8 runs sum to +53 passes for commands, and the one three-run case that
    // differs to -1: (53 / 8 - 1 / 3) / 61.
    expect(reading.overall?.cases).toBe(61);
    expect(reading.overall?.difference.toFixed(4)).toBe("0.1031");
    expect(reading.overall?.lower.toFixed(4)).toBe("0.0776");
  });

  it("fails the same runs with the modes exchanged, where commands sit ten points below tools", () => {
    const reading = seatEvaluationVerdict(exchanged);
    expect(reading.verdict).toBe("fail");
    expect(reading.reasons).toEqual([
      "commands' pass share reads -10.3 points against tools' over 61 cases, and its 95% bound of -12.9 is past the 5 points allowed",
    ]);
    // The nine cases three or more behind; the three that are two behind are not among them.
    expect(reading.rerun).toEqual([
      "answerOwnership/ownership-clean-reproduction",
      "approvalHandoff/hold",
      "approvalHandoff/save-and-defer",
      "firstmateSignOff/answer-close-now",
      "firstmateSignOff/answer-correction",
      "firstmateSignOff/answer-thanks",
      "firstmateSignOff/required-action-close",
      "heartbeat/new-last-part",
      "stepTitles/step-titles-sixteen-steps",
    ]);
  });

  it("clears a flagged case whose fresh commands runs pass two fewer", () => {
    // Settings capture's last eight recorded runs in each mode: tools passed 7 and commands 5.
    const reading = seatEvaluationVerdict(
      withFresh({
        tools: [true, true, true, true, true, false, true, true],
        commands: [false, true, true, true, false, true, false, true],
      }),
    );
    expect(reading).toMatchObject({ verdict: "pass", reasons: [], rerun: [] });
  });

  it("counts a flagged case a loss when its fresh commands runs again pass three fewer", () => {
    // No recorded case kept a gap through sixteen runs, so its fresh runs here repeat its first eight.
    const flagged = recorded.cases.find((c) => c.id === FLAGGED)!;
    const reading = seatEvaluationVerdict(
      withFresh({ tools: flagged.tools, commands: flagged.commands }),
    );
    expect(reading.verdict).toBe("fail");
    expect(reading.reasons).toEqual([
      "approvalHandoff/settings-capture passed 5 of its 8 commands runs against 8 with tools, and 5 of its 8 fresh commands runs against 8",
    ]);
  });

  it("flags a three-run case that commands passed twice fewer", () => {
    // The model-name wake case passed one of its three tools runs and no commands run on record;
    // read here as if tools had passed two.
    const cases = recorded.cases.map((c) =>
      c.id === "everydayModelNames/wake-gemini-neon" ? { ...c, tools: [true, true, false] } : c,
    );
    expect(seatEvaluationVerdict(cases).rerun).toEqual([
      FLAGGED,
      "everydayModelNames/wake-gemini-neon",
    ]);
  });

  it("reads no round while a case is short of its planned runs", () => {
    // The last recorded round ran each case five times in each mode: its 39 cases in the eight-run
    // groups still owe three runs, and the 22 in the three-run groups owe none.
    const five = recorded.cases.map((c) => ({
      ...c,
      tools: c.tools.slice(0, 5),
      commands: c.commands.slice(0, 5),
    }));
    const reading = seatEvaluationVerdict(five);
    expect(reading.verdict).toBe("rerun");
    expect(reading.overall).toBeUndefined();
    expect(reading.rerun).toHaveLength(39);
    expect(reading.rerun).not.toContain("everydayModelNames/wake-gemini-neon");
  });

  it("counts a run's malformed calls only once that command's help was read", () => {
    // The run sent a crew log line its command could not parse before reading any help, then read
    // the crew spawn help and sent a spawn line it could not parse: two malformed, one after help.
    expect(malformedAfterHelp(recorded.stalledRun.results)).toBe(1);
  });

  it("fails a commands run that made two malformed calls after help, and passes one that made one", () => {
    const counted = (count: number) =>
      seatEvaluationVerdict(
        withFresh({
          tools: [true, true, true, true, true, false, true, true],
          commands: [false, true, true, true, false, true, false, true],
        }).map((c) =>
          c.id === "stallRecovery/bounded-read-only-investigation"
            ? { ...c, malformedAfterHelp: [count, 0, 0] }
            : c,
        ),
      );
    expect(counted(1).verdict).toBe("pass");
    expect(counted(2)).toMatchObject({
      verdict: "fail",
      reasons: [
        "stallRecovery/bounded-read-only-investigation made 2 malformed calls after reading that command's help in commands run 1",
      ],
    });
  });
});
