import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  commit,
  computerAccount,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";
import { git } from "../workspace/git";

// Intent: INF-13309's finding 4, the captain's pick "Start a task now to build it": "A move
// finishes once the crewmate's conversation on the old computer is let go, instead of failing
// on it." Since Dec 7 every move off a computer that runs work that ended, but three, failed
// with "The task's conversation there is still held here." A Claude crewmate's client ends
// when the move lets its conversation go there, and that computer tells the home so
// (`ClaudeRollingSession.streamEnded`, a background_work_changed with no count); the home took
// that as a turn it did not follow and opened the conversation there again. Both sides are
// real here: the home, the computer, and git on each.

// Integration budget (docs/test-cohorts.md, "Budgets"): real git on both sides, as
// placedWorkingCopies.test.ts, whose budget this takes.
vi.setConfig({ testTimeout: 25_000 });

// As placedWorkingCopies.test.ts: git here runs at this run's own priority, since this file
// is about a placed task's move, not the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

describe("a task moving off a computer that runs work", () => {
  it("moves home with its work when that computer says its client ended while the work crosses", async () => {
    const project = await gitProject();
    const at = await world(() => project.forge(Buffer.from("")), {
      runsHere: true,
      signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
      served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    });
    const home = at.home();
    const { repo } = await adoptHere(home.repos, project.home);
    model([{ text: "Started on the footer." }]);
    await at.start("t-let-go", "Make the footer blue.", repo.id);
    await expect.poll(() => home.tasks.get("t-let-go")?.activity).toBe("idle");
    const there = at.folders("t-let-go").work;
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");

    // As the computer packs, it sends the home the next event it numbers for the
    // conversation the move let go: its client ended.
    const numbered = () =>
      (
        JSON.parse(readFileSync(join(at.folders("t-let-go").root, "state.json"), "utf8")) as {
          seq: number;
        }
      ).seq;
    const moveOut = home.placed.moveOut.bind(home.placed);
    const told: unknown[] = [];
    vi.spyOn(home.placed, "moveOut").mockImplementation(async (...args) => {
      const seq = numbered() + 1;
      await home.placed
        .answer(at.deviceId, "inf:work:events", {
          task: "t-let-go",
          events: [{ seq, at: Date.now(), event: { type: "background_work_changed" } }],
        })
        .then(
          () => told.push("taken"),
          (caught: unknown) => told.push(caught),
        );
      return moveOut(...args);
    });

    expect(
      await home.supervisor.moves.requestComputerMove("t-let-go", RUNS_ON_THIS_MAC, "captain"),
    ).toMatchObject({ ok: true });
    await expect
      .poll(() => home.tasks.get("t-let-go")?.shape?.computer_move, { timeout: 15_000 })
      .toBeUndefined();

    expect(told).toHaveLength(1);
    expect(home.tasks.get("t-let-go")?.deviceId ?? null).toBeNull();
    const here = home.tasks.get("t-let-go")?.worktreeDir ?? "";
    expect(await git(here, ["rev-parse", "HEAD"])).toBe(tip);
    const lines = home.tasks.timeline("t-let-go").map((event) => event.text);
    expect(lines).toContain(
      "the captain moved it from Mac mini to this computer; it keeps its key, branch, working copy and files",
    );
    expect(lines.filter((text) => text.includes("did not finish"))).toEqual([]);
  });
});
