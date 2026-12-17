import { HERE } from "@shared/deviceNames";
import { describe, expect, it, vi } from "vitest";
import {
  AIR,
  computerMoveHome,
  MINI,
  REAL_GIT_WAIT,
} from "../../../tests/helpers/computerMoveHome";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import type { CrewMachines } from "../placed/crewMachines";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// INF-13309's finding 4, the captain's pick "Start a task now to build it": "A move waits for
// the old computer to let go of the conversation, then finishes", and "A move that does not
// finish wakes your first mate, which answers on the card or message that asked for it." Its
// care list: "The hold may guard a real case, a turn still running there. The move waits for
// it and never cuts it." Keep the real-Git integration budget (docs/test-cohorts.md).
describe("a started task's move and the conversation it leaves (real git)", {
  timeout: 10_000,
}, () => {
  const { startedHere } = computerMoveHome();

  it("packs nothing while the computer it leaves keeps the conversation for a turn there, and moves once it lets go", async () => {
    const h = await startedHere();
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    // The Mac mini's side of `inf:session:detach`: it keeps the conversation
    // while its crewmate carries a turn on there, then lets it go.
    const working = { there: true };
    const letGoThere = vi.fn(async () => !working.there);
    Object.assign(h.machines, { letGoThere } satisfies Partial<CrewMachines>);

    expect((await h.supervisor.moves.requestComputerMove(h.taskId, AIR, "captain")).ok).toBe(true);
    await h.supervisor.moves.driveComputerMoves();
    await vi.waitFor(() => expect(letGoThere).toHaveBeenCalledWith(MINI, h.taskId));
    await vi.waitFor(() => expect(h.supervisor.moves.isCrossing(h.taskId)).toBe(false));
    expect(h.moveOut).not.toHaveBeenCalled();
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: MINI });
    expect(h.tasks.get(h.taskId)?.shape?.computer_move).toMatchObject({
      phase: "waiting",
      to: AIR,
    });
    const lines = () => h.tasks.timeline(h.taskId).map((event) => event.text);
    expect(lines().filter((text) => text.includes("did not finish"))).toEqual([]);

    working.there = false;
    await h.supervisor.moves.driveComputerMoves();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(AIR);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(h.moveOut).toHaveBeenCalledTimes(1);
    expect(lines().filter((text) => text.includes("did not finish"))).toEqual([]);
    await h.supervisor.disposeAll();
  });

  it("wakes the first mate once when a move asked on a card does not finish, naming that card", async () => {
    const h = await startedHere({ moveIn: "fail" });
    const record = h.tasks.get(h.taskId);
    expect(
      (
        await h.supervisor.moves.requestComputerMove(
          h.taskId,
          MINI,
          "firstmate",
          [],
          false,
          "card-move-meter",
        )
      ).ok,
    ).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
      REAL_GIT_WAIT,
    );
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    const told = h.opWakes.filter(({ wake }) => wake.facts.kind === "computer-move-unfinished");
    expect(told).toEqual([
      expect.objectContaining({
        origin: "agent",
        ref: h.taskId,
        wake: {
          facts: {
            kind: "computer-move-unfinished",
            task: { id: h.taskId, key: record?.key, title: "Fix the meter" },
            from: HERE.this,
            to: "Kun's Mac mini",
            reason: "the Mac mini's disk is full",
            by: "firstmate",
            card: "card-move-meter",
            at: expect.any(Number),
          },
        },
      }),
    ]);
    await h.supervisor.disposeAll();
  });
});
