import { describe, expect, it, vi } from "vitest";
import {
  computerAccount,
  placedWorldHooks,
  stops,
  world,
} from "../../../tests/helpers/placedWorld";
import {
  scriptedClaudeCleanup,
  scriptedClaudeWorld,
} from "../../../tests/helpers/scriptedClaudeContract";
import { GENERATE_IMAGE_TOOL_NAME } from "../pi/generateImageTool";

/**
 * A crewmate's picture tool on a computer that runs work
 * (docs/image-generation.md) across a restart of the home or of that
 * computer: the conversation there opens again on the tools it opened with.
 */

// Integration budget (docs/test-cohorts.md): real git on the computer and
// here and two restarts across the real connection, as in placedJobs.test.ts.
vi.setConfig({ testTimeout: 10_000 });
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
placedWorldHooks({ now: Date.now, reset: () => {} });

describe("a Claude crewmate's pictures on a computer that runs work", () => {
  // INF-14677's goal: a reopen never drops `generate_image` and brings it
  // back, so no Claude crewmate starts over for that alone. Its Dec 13
  // records: three conversations there started over with the same
  // instructions and only that tool gone. The computer's restart reopens the
  // conversation on the instructions it opened with (`withToolsNow`), so the
  // tool they name stays; the home's restart opens it again only once that
  // computer's sign-ins are read since, so the tool is served as before.
  it.each(["home", "computer"] as const)(
    "keeps generate_image and the same conversation when the %s restarts",
    async (restarted) => {
      const claude = await scriptedClaudeWorld();
      stops.push(scriptedClaudeCleanup);
      const at = await world(undefined, {
        claude,
        pictures: true,
        signedInTo: [computerAccount("acct_codex", "openai-codex")],
      });
      claude.answer({ text: "Drawing the icon." });
      await at.start("t-pictures", "Draw the app icon.");
      const home = at.home();
      await expect.poll(() => home.tasks.get("t-pictures")?.activity).toBe("idle");
      const earlier = home.tasks.get("t-pictures")?.sessionFile ?? "";
      expect(earlier).not.toBe("");
      expect(at.openedSpecs.at(-1)?.tools).toContain(GENERATE_IMAGE_TOOL_NAME);
      const opens = at.openedSpecs.length;

      if (restarted === "home") await at.restartHome();
      else await at.restartComputer();
      await at.inReach("t-pictures");
      const after = at.home();
      claude.answer({ text: "Drew it." });
      await after.supervisor.steer.steerCrewmate("t-pictures", "Make it round.", "captain");
      await expect.poll(() => after.tasks.get("t-pictures")?.outcome).toBe("Drew it.");

      const reopened = at.openedSpecs.slice(opens);
      expect(reopened.length).toBeGreaterThan(0);
      for (const spec of reopened) expect(spec.tools).toContain(GENERATE_IMAGE_TOOL_NAME);
      expect(after.tasks.get("t-pictures")?.sessionFile).toBe(earlier);
      expect(after.tasks.archive.sessions("t-pictures")).toHaveLength(1);
    },
  );
});
