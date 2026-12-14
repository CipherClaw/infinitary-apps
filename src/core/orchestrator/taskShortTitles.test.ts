/**
 * A task's short title (the captain's ask for crew labels showing "a short
 * max-3-word desc of the task"; INF-13224's approved plan, part
 * task-short-title; docs/task-record.md, "A task's short title"). Whoever
 * writes a title writes it - the first mate's spawn, planned task and title
 * edit, a crewmate's follow-up and program - and one past its room is refused
 * naming the room and its length, with nothing filed or changed. The board
 * and a task's detail carry it. Each case drives the supervisor's intake,
 * the crewmate's own tools or the record's writers, and reads the record.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SHORT_TITLE_MAX } from "@shared/taskTitle";
import { describe, expect, it, vi } from "vitest";
import {
  bundledRunbooks,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { fileFollowupToolFor } from "../pi/crewmateTaskTools";
import { bindTool } from "../session/tools";
import { forkChildProcess } from "../sql/forkChildProcess";
import { TaskProtocol } from "../tasks/taskProtocol";
import { seedProject } from "../workspace/seedProject";
import type { CrewmateSpec } from "./crewSession";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Four words, the plan's own example of one word too many.
const FOUR_WORDS = "Crew label setting choice";
// Three words, but 25 characters: one past the room.
const LONG_WORDS = "Internationalization ab c";

/** A crewmate on its first turn in "meter", with its follow-up tool bound. */
async function working() {
  const h = setup(fakeCrewmate());
  seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/octo/meter.git",
    delivery: "direct-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Correct the meter",
    shortTitle: "Meter count",
    intent: intentOf("make the meter count every press"),
    repoId: "meter",
  });
  await tick();
  const followup = h.specs.at(-1)?.onFollowup;
  if (!followup) throw new Error("the crewmate's follow-up tool is not bound");
  return { ...h, taskId, followup };
}

describe("a task's short title", () => {
  it("is saved as its author wrote it, and the board and the task's detail carry it", async () => {
    expect(LONG_WORDS.length).toBe(SHORT_TITLE_MAX + 1);
    const h = await working();
    expect(h.tasks.get(h.taskId)?.shortTitle).toBe("Meter count");
    const planned = h.supervisor.intake.plan({
      title: "Choose what crew labels show",
      shortTitle: "Crew labels",
      intent: intentOf("let the captain choose what crew labels show"),
      repoId: "meter",
    });
    expect(planned.shortTitle).toBe("Crew labels");
    const followup = h.followup({
      title: "Name the meter's unit in its label",
      shortTitle: "Meter unit",
      goal: "The meter's label names its unit.",
      why: "The label shows a bare number.",
    });
    expect(followup).toContain("Filed follow-up");
    const filed = h.tasks.list().find((row) => row.title === "Name the meter's unit in its label");
    expect(filed?.shortTitle).toBe("Meter unit");
    const bare = h.supervisor.intake.plan({
      title: "Count presses while the meter sleeps",
      intent: intentOf("count presses while the meter sleeps"),
      repoId: "meter",
    });
    expect(bare.shortTitle).toBeNull();

    const protocol = new TaskProtocol({
      tasks: h.tasks,
      repos: h.repos,
      cards: { listOpen: () => [], snapshot: () => [] },
      startAttempt: (id) => h.tasks.starts.startAttemptOf(id),
      broadcastEvent: () => {},
      emit: () => {},
    });
    const row = (id: string) => protocol.board().tasks.find((task) => task.id === id);
    expect(row(planned.id)?.shortTitle).toBe("Crew labels");
    expect(row(filed?.id ?? "")?.shortTitle).toBe("Meter unit");
    expect(row(bare.id)).toBeDefined();
    expect(row(bare.id)?.shortTitle).toBeUndefined();
    expect(protocol.detail(planned.id).shortTitle).toBe("Crew labels");
    protocol.dispose();
  });

  it("past its room is refused to its author, naming the room and its length, and nothing is saved", async () => {
    const h = await working();
    const before = h.tasks.list().length;
    for (const [shortTitle, words, characters] of [
      [FOUR_WORDS, 4, FOUR_WORDS.length],
      [LONG_WORDS, 3, 25],
    ] as const) {
      const named = `The short title is ${words} words and ${characters} characters, and a short title holds at most 3 words and 24 characters`;
      // The first mate's spawn_crewmate and create_task.
      await expect(
        h.supervisor.intake.commission({
          title: "Choose what crew labels show",
          shortTitle,
          intent: intentOf("let the captain choose what crew labels show"),
          repoId: "meter",
        }),
      ).rejects.toThrow(`Nothing was spawned. ${named}`);
      expect(() =>
        h.supervisor.intake.plan({
          title: "Choose what crew labels show",
          shortTitle,
          intent: intentOf("let the captain choose what crew labels show"),
          repoId: "meter",
        }),
      ).toThrow(`Nothing was filed. ${named}`);
      // The first mate's update_task.
      expect(() => h.tasks.updateFields(h.taskId, { shortTitle }, "firstmate")).toThrow(named);
      // A crewmate's file_followup.
      expect(() =>
        h.followup({
          title: "Name the meter's unit in its label",
          shortTitle,
          goal: "The meter's label names its unit.",
          why: "The label shows a bare number.",
        }),
      ).toThrow(`Nothing was filed. ${named}`);
    }
    expect(h.tasks.list()).toHaveLength(before);
    expect(h.tasks.get(h.taskId)?.shortTitle).toBe("Meter count");
    // Exactly three words in exactly 24 characters fit, saved as written.
    const fits = "Internationalization a b";
    expect(fits.length).toBe(SHORT_TITLE_MAX);
    expect(
      h.supervisor.intake.plan({
        title: "Translate the meter",
        shortTitle: fits,
        intent: intentOf("translate the meter"),
        repoId: "meter",
      }).shortTitle,
    ).toBe(fits);
  });

  it("follows a title edit: a new one is saved, and a new title alone drops the old", async () => {
    const h = await working();
    expect(
      h.tasks.updateFields(
        h.taskId,
        { title: "Count every press on the meter", shortTitle: "Press count" },
        "firstmate",
      ),
    ).toContain('short title "Press count"');
    expect(h.tasks.get(h.taskId)?.shortTitle).toBe("Press count");
    // A new title without one: the old short title named the old title.
    expect(
      h.tasks.updateFields(h.taskId, { title: "Count presses while asleep" }, "firstmate"),
    ).toContain("short title cleared");
    expect(h.tasks.get(h.taskId)?.shortTitle).toBeNull();
    // A short title alone keeps the title.
    h.tasks.updateFields(h.taskId, { shortTitle: "Asleep presses" }, "firstmate");
    expect(h.tasks.get(h.taskId)).toMatchObject({
      title: "Count presses while asleep",
      shortTitle: "Asleep presses",
    });
    // An edit of other fields keeps it.
    h.tasks.updateFields(h.taskId, { priority: 1 }, "firstmate");
    expect(h.tasks.get(h.taskId)?.shortTitle).toBe("Asleep presses");
  });

  it("reaches the follow-up through the crewmate's tool as it names it, short_title", async () => {
    const h = await working();
    const tool = bindTool(fileFollowupToolFor(), h.specs.at(-1) as CrewmateSpec);
    await tool.run({
      title: "Name the meter's unit in its label",
      short_title: "Meter unit",
      goal: "The meter's label names its unit.",
      why: "The label shows a bare number.",
    });
    const filed = h.tasks.list().find((row) => row.title === "Name the meter's unit in its label");
    expect(filed?.shortTitle).toBe("Meter unit");
  });

  it("names a crewmate's program, and its parts, whose titles the host makes, carry none", async () => {
    const sessions = [fakeCrewmate(), fakeCrewmate()];
    const h = setup(sessions[0] as FakeCrewmate, {
      crewmates: sessions.slice(1),
      programProcess: forkChildProcess(
        fileURLToPath(new URL("../program/programProcess.ts", import.meta.url)),
      ),
      runbooks: bundledRunbooks(),
    });
    const dir = scratchDir("infinitary-short-title-program-");
    execFileSync("git", ["-C", dir, "init", "--initial-branch=main"]);
    const { repo } = await h.repos.setup({ kind: "adopt", path: dir, name: "meterlab" });
    await h.supervisor.intake.commission({
      title: "Cap the meter's results",
      intent: intentOf("cap what the meter renders; use start_program to do this"),
      repoId: repo.id,
    });
    await vi.waitFor(() => expect(sessions[0]?.promptCalls).toHaveLength(1), {
      timeout: 20_000,
      interval: 25,
    });
    const refused = await h.specs[0]?.onStartProgram?.({
      title: "Audit the meter",
      shortTitle: FOUR_WORDS,
      goal: "Every defect in the meter is found.",
      script: 'return await task("Find a defect in the meter.");',
      bound: 1,
    });
    expect(refused).toContain("Nothing was filed. The short title is 4 words");
    expect(h.tasks.list().some((row) => row.shape?.program)).toBe(false);
    await h.specs[0]?.onStartProgram?.({
      title: "Audit the meter",
      shortTitle: "Meter audit",
      goal: "Every defect in the meter is found.",
      script: 'return await task("Find a defect in the meter.");',
      bound: 1,
    });
    const program = h.tasks.list().find((row) => row.shape?.program);
    expect(program?.shortTitle).toBe("Meter audit");
    const part = await vi.waitFor(
      () => {
        const found = h.tasks.graph.children(program?.id ?? "")[0];
        if (!found) throw new Error("the program has filed no part yet");
        return found;
      },
      { timeout: 20_000, interval: 25 },
    );
    expect(part.shape?.program_part).toBeDefined();
    expect(part.shortTitle).toBeNull();
  });

  it("files a plan part with the short title its plan card declared, and refuses one past its room", async () => {
    const part = (id: string, shortTitle?: string) => ({
      id,
      title: `Build the ${id} part`,
      ...(shortTitle ? { short_title: shortTitle } : {}),
      goal: `Build the ${id} part of the crew labels.`,
      kind: "implement",
      needs: [],
    });
    const h = await plannerWithPlanCard({
      parts: [part("short-title", "Short title"), part("label-choice")],
      required_actions: [],
    });
    await expect(
      h.planCard({
        id: "gemini-plan-too-long",
        parts: [part("too-long", FOUR_WORDS)],
        required_actions: [],
      }),
    ).rejects.toThrow(
      "parts[0].short_title: The short title is 4 words and 25 characters, and a short title holds at most 3 words and 24 characters",
    );
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers: [] });
    await tick();
    const started = h.supervisor.startPlan(h.taskId, {});
    await tick();
    if ("refused" in started) throw new Error(started.refused);
    const filed = (id: string) =>
      h.tasks.get(started.filed.find((entry) => entry.id === id)?.task.id ?? "");
    expect(filed("short-title")?.shortTitle).toBe("Short title");
    expect(filed("label-choice")?.shortTitle).toBeNull();
  });
});
