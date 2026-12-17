import type { ReasoningCapabilities, ReasoningChoice } from "@shared/modelSlots";
import { describe, expect, it } from "vitest";
import { effectiveReasoning } from "../routing/modelSlots";
import { openingThinking, thinkingCapabilitiesOf, thinkingChoiceOf } from "./acpReading";

/**
 * Formal verification (bounded check, INF-11388 part 2, outside issues #997
 * and #982). Rules:
 * 1. "A session never sends a thinking level the chosen model does not offer."
 * 2. "A model's thinking menu lists exactly the levels the program offers it."
 * 3. "The board's effective level for a level's default (Auto) equals what a
 *    session on that model sends."
 *
 * Every subset of the six levels Google's ACP guide names for the program's
 * thought_level option (64 subsets), each asked level the app sends and Off
 * (6), with and without Quick care (2): 768 cases on the real reading
 * (`thinkingChoiceOf`), menu (`thinkingCapabilitiesOf`), session choice
 * (`openingThinking`) and board (`effectiveReasoning`). The values are the
 * program's recorded ones where `tests/fixtures/antigravity/session-new.json`
 * holds them (Low to Extra) and the guide's names lowercased for None and Max.
 */
const PROGRAM_LEVELS = [
  { value: "none", name: "None", rung: undefined },
  { value: "low", name: "Low", rung: "low" },
  { value: "medium", name: "Medium", rung: "medium" },
  { value: "high", name: "High", rung: "high" },
  { value: "xhigh", name: "Extra", rung: "xhigh" },
  { value: "max", name: "Max", rung: "max" },
] as const;
const RUNGS: readonly ReasoningChoice[] = ["low", "medium", "high", "xhigh", "max"];
const ASKED = [...RUNGS, "off"] as const;

function optionList(offered: readonly (typeof PROGRAM_LEVELS)[number][]) {
  return {
    configOptions: [
      {
        id: "model",
        category: "model",
        type: "select",
        currentValue: "gemini-4-hydrogen",
        options: [{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }],
      },
      {
        id: "thought_level",
        name: "Thinking Level",
        category: "thought_level",
        type: "select",
        currentValue: offered[0]?.value,
        options: offered.map(({ value, name }) => ({ value, name })),
      },
    ],
  };
}

describe("an Antigravity model's thinking levels (bounded check)", () => {
  it("holds for every offered subset, asked level and care (768 cases)", () => {
    let cases = 0;
    for (let mask = 0; mask < 1 << PROGRAM_LEVELS.length; mask++) {
      const offered = PROGRAM_LEVELS.filter((_, index) => mask & (1 << index));
      const rungs = RUNGS.filter((rung) => offered.some((level) => level.rung === rung));
      const choice = thinkingChoiceOf(optionList(offered));
      const menu = thinkingCapabilitiesOf(choice);
      const label = offered.map((level) => level.name).join(",") || "nothing";

      // Rule 2: the menu lists exactly the offered rungs, lowest first.
      const expected: ReasoningCapabilities =
        rungs.length > 0 ? { levels: rungs } : { levels: [], fixed: "default" };
      expect(menu, label).toEqual(expected);

      for (const asked of ASKED) {
        for (const quick of [false, true]) {
          cases++;
          const sent = openingThinking(choice, asked, quick);
          // Rule 1: a value sent is one the model offers, and a rung of it.
          if (sent.value !== undefined) {
            const level = offered.find((candidate) => candidate.value === sent.value);
            expect(level?.rung, `${label} ${asked} ${quick}`).toBe(sent.reasoning.level);
          } else {
            expect(sent.reasoning, `${label} ${asked} ${quick}`).toEqual({ level: "default" });
          }
          // Rule 3: the board shows what the session sends, Quick care aside.
          if (asked !== "off" && !quick) {
            expect(effectiveReasoning(menu, asked).level, `${label} ${asked}`).toBe(
              sent.reasoning.level,
            );
          }
        }
      }
    }
    expect(cases).toBe(768);
  });
});
