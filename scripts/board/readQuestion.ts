import { SEAT_COMMAND_TOOL_NAME } from "../../src/core/axi/seatCommands";
import type { Scenario } from "../../tests/e2e/mockProvider";

/**
 * The scoreboard's second typed message: a question about two named files
 * in a project, which asks for reading and nothing else. The stand-in
 * answers it the way the first mate does with its commands on: one line
 * reads both files through its project read verb, the next shows the
 * answer on its own card, and its last answer is its closing words, with no
 * crewmate. A change to how the app answers such a question changes this
 * script in the same change, so the scoreboard's count follows the app.
 */

export const READ_PROJECT_ID = "repo-board";
export const READ_PROJECT_NAME = "meterlab";
export const READ_FILES = {
  "README.md":
    "# meterlab\n\nA small library that reads a water meter's pulses and turns them into litres.\n\nRun `npm test` to check it.\n",
  "src/meter.ts":
    "/** Litres per pulse for the meter this library reads. */\nexport const LITRES_PER_PULSE = 0.5;\n\nexport function litres(pulses: number): number {\n  return pulses * LITRES_PER_PULSE;\n}\n",
} as const;
export const READ_QUESTION =
  "In meterlab, what does README.md say the project is for, and what does src/meter.ts export? Only read them; change nothing.";
const ANSWER_TITLE = "meterlab reads water meter pulses as litres";
const ANSWER_BODY =
  "<p>README.md says meterlab turns a water meter's pulses into litres.</p>" +
  "<p><code>src/meter.ts</code> exports <code>LITRES_PER_PULSE</code> (0.5) and <code>litres(pulses)</code>.</p>";

const READ_LINE = Object.keys(READ_FILES)
  .map((path) => `infinitary-project-axi read --project ${READ_PROJECT_NAME} --path ${path}`)
  .join("; ");
const ANSWER_LINE = [
  `infinitary-card-axi emit --title '${ANSWER_TITLE}' --answering --body "$(cat <<'EOF'`,
  ANSWER_BODY,
  "EOF",
  ')"',
].join("\n");

/**
 * The scenario for one stand-in, and whether the first mate has ended its
 * turn: both files read, the answer on its card, and its last step answered
 * with words alone.
 */
export function readQuestion(): { scenario: Scenario; finished: () => boolean } {
  let answered = false;
  let finished = false;
  const scenario: Scenario =
    () =>
    ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
      if (!wantsStream || !isFirstmate) return undefined;
      if (!hasToolResults) {
        if (!latestUserTail.includes(READ_QUESTION)) return undefined;
        return { calls: [{ name: SEAT_COMMAND_TOOL_NAME, args: { command: READ_LINE } }] };
      }
      if (answered) {
        if (finished) return undefined;
        finished = true;
        return { text: "Answered on a card." };
      }
      answered = true;
      return { calls: [{ name: SEAT_COMMAND_TOOL_NAME, args: { command: ANSWER_LINE } }] };
    };
  return { scenario, finished: () => finished };
}
