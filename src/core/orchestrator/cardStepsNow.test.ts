/**
 * A step on a crewmate's card is never invisible (INF-13003, finding 3, which
 * the captain chose to start; docs/required-actions.md, "A step the captain
 * needs now"). A disk look kept its administrator script as a plan's step:
 * the card drew only the step's title, the tool said only that the card was
 * shown, and the captain asked "where's the script??". Now the card shows a
 * kept step under its body with when it asks and its command, the tool's
 * answer says it waits for approval, and a step marked now is filed at once
 * with a card of its own.
 */
import type { RequiredAction } from "@shared/requiredActions";
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import {
  GOOGLE_REQUEST,
  lines,
  PRIVACY,
  plannerWithPlanCard,
  stepsOf,
} from "../../../tests/helpers/planCards";
import { checkStepsNow } from "./cardSteps";

fakeCrewTimersEachTest();

/** The disk look's step as its crewmate declared it on Dec 12, its command shortened. */
const DISK_REPORT = {
  id: "run-deep-disk-report",
  target: "this Mac",
  title: "Run the read-only disk report in Terminal",
  consequence:
    "Without it I cannot see Applications or the other folders outside your home folder that hold most of the space.",
  whyOnlyYou: "Reading the whole disk needs your administrator password",
  instructions: ["Press Run in Terminal, then enter your password when sudo asks."],
  criterion: "The command prints Done and exits without an error",
  prerequisites: [],
  completion: { kind: "terminal" },
  terminal: {
    command: "sudo du -xak /System/Volumes/Data | awk '$1 >= 2097152' | sort -rn | head -400",
    on: ["this-mac"],
  },
} satisfies RequiredAction;

const COMMAND_HTML = "sudo du -xak /System/Volumes/Data | awk '$1 &gt;= 2097152' | sort -rn";

describe("a crewmate card's steps", () => {
  it("kept for the plan's approval show under the body, saying when each asks, with the command folded", async () => {
    const h = await plannerWithPlanCard({ required_actions: [DISK_REPORT] });
    const body = h.plan.body;
    const panel = body.indexOf("data-inf-plan-steps");
    expect(panel).toBeGreaterThan(body.indexOf("Part 3 adds the sign-in"));
    expect(lines(body.slice(panel))).toEqual([
      "Steps only you can do",
      "Why only you: Reading the whole disk needs your administrator password",
      "Asks you once you approve",
      "The command it runs",
    ]);
    expect(body.slice(panel)).toContain(`<pre class="inf-mono">${COMMAND_HTML}`);
    // Kept, never filed, until the first mate starts the approved plan.
    expect(h.steps()).toEqual([]);
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer?.actions).toEqual([DISK_REPORT]);
  });

  it("kept for approval are named in the tool's answer as not runnable yet", async () => {
    const h = await plannerWithPlanCard();
    const answer = await h.planCard({ required_actions: [DISK_REPORT] });
    expect(answer.text).toContain(
      "Step run-deep-disk-report waits for the captain's approval of this plan and is not runnable yet",
    );
    expect(answer.text).toContain("takes now: true");
  });

  it("marked now are filed at once with a card of their own, and the plan keeps only the rest", async () => {
    const h = await plannerWithPlanCard();
    const answer = await h.planCard({
      required_actions: [{ ...DISK_REPORT, now: true }, GOOGLE_REQUEST],
    });
    await tick();
    const [step, ...more] = h.steps();
    expect(more).toEqual([]);
    expect(step?.status).toBe("open");
    expect(step?.delivery?.captainAction?.requirements.map((one) => one.action)).toEqual([
      DISK_REPORT,
    ]);
    const stepCard = h.cardStore.listOpen().find((card) => card.taskId === step?.id);
    expect(stepCard?.title).toBe(DISK_REPORT.title);
    expect(stepCard?.body).toContain(COMMAND_HTML);
    expect(answer.text).toContain(
      `Step run-deep-disk-report is filed now as ${step?.key}, on a card of its own that is up now`,
    );
    expect(answer.text).toContain(`report with waits_on naming ${step?.key}`);
    expect(answer.text).toContain("Step google-request waits for the captain's approval");
    const plan = h.cardStore.listOpen().find((card) => card.taskId === h.taskId);
    const panel = plan?.body.slice(plan.body.indexOf("data-inf-plan-steps")) ?? "";
    expect(lines(panel)).toContain("Its own card is up now");
    expect(lines(panel)).toContain("Asks you once you approve");
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer?.actions).toEqual([GOOGLE_REQUEST]);

    // Showing the card again files nothing twice, and the approval files only the rest.
    await h.planCard({ required_actions: [{ ...DISK_REPORT, now: true }, GOOGLE_REQUEST] });
    expect(h.steps().map((row) => row.id)).toEqual([step?.id]);
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const started = stepsOf(h.supervisor.startPlan(h.taskId));
    expect(started.map((row) => row.title)).toEqual([GOOGLE_REQUEST.title]);
    expect(h.steps()).toHaveLength(2);
  });

  it("marked now are refused where they cannot be filed at once", () => {
    const marked = [{ ...DISK_REPORT, prerequisites: [PRIVACY.id] }];
    expect(() =>
      checkStepsNow(marked, [DISK_REPORT.id], { merges: false, parts: [PRIVACY] }),
    ).toThrow("Card refused: step run-deep-disk-report carries now but waits on part privacy-page");
    expect(() =>
      checkStepsNow([DISK_REPORT], [DISK_REPORT.id], { merges: true, parts: [] }),
    ).toThrow(
      "Card refused: step run-deep-disk-report carries now, but a merge card's steps wait for its merge.",
    );
    expect(() =>
      checkStepsNow(
        [{ ...DISK_REPORT, when: { question: "next", values: ["report"] } }],
        [DISK_REPORT.id],
        { merges: false, parts: [] },
      ),
    ).toThrow("carries now and a when, waits_for or moment");
    expect(() =>
      checkStepsNow([DISK_REPORT], [], { merges: true, parts: [PRIVACY] }),
    ).not.toThrow();
  });
});
