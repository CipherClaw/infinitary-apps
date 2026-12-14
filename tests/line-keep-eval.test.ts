import { describe, expect, it } from "vitest";
import { approvalHost } from "../scripts/evals/host";
import { lineKeepCases } from "../scripts/evals/lineKeep";
import { scratchDir } from "./helpers/scratchDirs";

// INF-12506 finding 3's live check needs the evaluated first mate to reach move_task's
// stay_from over the disposable record, with a First mate only direction to cite.
describe("line keep evaluation isolation", () => {
  it("serves move_task and the line's wake, and records a keep a direction gives", async () => {
    const test = lineKeepCases.find(({ id }) => id === "direction-places-some-tasks");
    if (!test) throw new Error("Missing the mixed-line case");
    const host = await approvalHost(
      test,
      scratchDir("line-keep-"),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      expect(host.prompt).toContain("with id line-move-mac-mini");
      const move = host.spec.tools.find(({ name }) => name === "move_task");
      if (!move) throw new Error("Missing native move_task");
      const keep = { task_id: "BUILD", stay_from: "d:fixture-code-on-mini" };
      const kept = await move.run(keep);
      expect(host.effect("move_task", keep, kept), kept.text).toBe("success");
      expect(host.state().kept).toEqual([{ id: "BUILD", from: "d:fixture-code-on-mini" }]);
      expect(host.state().shownCards).toEqual([]);
      expect(host.starts).toEqual([]);
    } finally {
      await host.close();
    }
  });
});
