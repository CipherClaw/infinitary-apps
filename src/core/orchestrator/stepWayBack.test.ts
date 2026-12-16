import * as m from "@shared/i18n/messages.generated";
import type { RequiredAction } from "@shared/requiredActions";
import { describe, expect, it } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest, setup } from "../../../tests/helpers/crewHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { seedTask } from "../tasks/seedTask";
import { stepWayBack } from "../tasks/stepWaits";
import { TaskGraph } from "../tasks/taskGraph";

// INF-14081, part step-way-back, which the captain approved: "a step the
// captain puts off always has a recorded way back" (docs/required-actions.md,
// "A step's way back"). The rule, from that plan: the first mate can take an
// open step's card down only while a recorded wait holds it, and then the
// same card comes back once every wait clears, with no second step; after the
// captain's Not now, a wait recorded later brings the card back the same way,
// and the step's timeline says what brings it back or that nothing is set to.
//
// This bounded check runs every case on the real task record and card stack:
// each subset of the three waits a step takes (linked work, a tag, an outside
// event), put on the step while its card is up or after the captain's Not
// now. The app's sweep runs after each event, as its tick would.

fakeCrewTimersEachTest();

const TELL: RequiredAction = {
  id: "tell-reporter",
  target: "the community chat",
  title: "Tell the reporter the fix is in a release",
  consequence: "Until then the reporter does not know the fix shipped.",
  instructions: ["Reply in the reporter's thread with the release's name."],
  criterion: "The reporter has the release's name.",
  prerequisites: [],
  completion: { kind: "manual", label: "I told them" },
};

type Wait = "linked work" | "tag" | "outside event";
const WAITS: readonly Wait[] = ["linked work", "tag", "outside event"];
type Put = "while its card is up" | "after Not now";

async function shownStep() {
  const h = setup(fakeCrewmate());
  seedTask(h.tasks, { id: "fix-source", title: "Fix the negative reading", status: "completed" });
  h.tasks.delivery.declareRequiredActions(
    "fix-source",
    { cardId: "card-fix-1", offerId: "offer-1", actions: [TELL] },
    true,
  );
  const step = h.tasks.listOpen().find((row) => row.delivery?.captainAction);
  if (!step) throw new Error("the step filed no task");
  const card = () => h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
  const record = () => {
    const row = h.tasks.get(step.id);
    if (!row) throw new Error("the step is gone");
    return row;
  };
  const sweep = () => h.supervisor.watch.sweepGates(Date.now());
  await sweep();
  const shown = card();
  if (!shown) throw new Error("the step's card did not go up");
  return { h, step, card, cardId: shown.id, record, sweep };
}

type Step = Awaited<ReturnType<typeof shownStep>>;

/** How the first mate puts each wait on the step, and what clears it. */
const PUT: Record<Wait, { put: (f: Step) => void; clear: (f: Step) => Promise<void> | void }> = {
  "linked work": {
    put: (f) => {
      seedTask(f.h.tasks, { id: "docs-fix", title: "Fix the help page", status: "queued" });
      f.h.tasks.graph.link("docs-fix", f.step.id, "blocks", "firstmate");
    },
    clear: (f) => f.h.tasks.close("docs-fix", { status: "done", reason: "merged", actor: "host" }),
  },
  tag: {
    put: (f) => {
      seedTask(f.h.tasks, { id: "fix", title: "Fix the negative reading", status: "queued" });
      seedDelivery(f.h.tasks, "fix", { mergedSha: "a".repeat(40) });
      f.h.tasks.close("fix", { status: "done", reason: "merged", actor: "host" });
      f.h.tasks.graph.link("fix", f.step.id, "blocks", "firstmate");
      f.h.tasks.updateFields(
        f.step.id,
        { sideEffect: true, moment: "tag", momentTag: "^v[0-9]+\\.[0-9]+\\.[0-9]+$" },
        "firstmate",
      );
    },
    // The tag watcher's look: a matching tag now holds exactly the merged work the step waits on.
    clear: (f) => {
      const row = f.record();
      const inputs = TaskGraph.tagInputs(
        row.shape?.side_effect_tag,
        f.h.tasks.graph.mergedWaits(row),
      );
      f.h.tasks.graph.holdTagged(new Map([[f.step.id, { inputs, tag: "v1.0.0" }]]));
    },
  },
  "outside event": {
    put: (f) => f.h.supervisor.holdRules.awaitEvent(f.record(), "a workflow run succeeds"),
    clear: async (f) => {
      expect((await f.h.supervisor.holdRules.hold(f.step.id, null)).ok).toBe(true);
    },
  },
};

const SUBSETS: Wait[][] = [0, 1, 2, 3, 4, 5, 6, 7].map((bits) =>
  WAITS.filter((_, index) => bits & (1 << index)),
);
const CASES = SUBSETS.flatMap((waits) =>
  (["while its card is up", "after Not now"] as Put[]).map((put) => ({
    waits,
    put,
    name: waits.length ? waits.join(" + ") : "no wait",
  })),
);

describe("a step's way back (bounded check, INF-14081 part step-way-back)", () => {
  it.each(CASES)("$name, put $put", async ({ waits, put }) => {
    const f = await shownStep();
    const steps = () => f.h.tasks.listOpen().filter((row) => row.delivery?.captainAction).length;
    if (put === "after Not now") {
      f.h.supervisor.cardActions.act(f.cardId, "defer");
      expect(f.card()).toBeUndefined();
      // Nothing was set when the captain put it off, and the timeline says so.
      expect(f.h.tasks.timeline(f.step.id).map((event) => event.text)).toContain(
        m.taskNoteStepPutOffNothing(),
      );
    }
    for (const wait of waits) PUT[wait].put(f);

    if (put === "while its card is up") {
      const close = () => f.h.supervisor.closeCard(f.cardId, { kind: "firstmate" }, "later");
      if (waits.length === 0) {
        expect(close).toThrow("no wait is set to bring it back once it goes down");
        expect(f.card()?.id).toBe(f.cardId);
        expect(stepWayBack(f.h.tasks.graph, f.record())).toEqual({ kind: "none" });
        return;
      }
      expect(close()).toContain("Closed card");
    }
    await f.sweep();
    if (waits.length === 0) {
      // Put off with nothing set: it stays down, and its row says nothing brings it back.
      expect(f.card()).toBeUndefined();
      expect(f.record().delivery?.captainAction?.state).toBe("deferred");
      expect(stepWayBack(f.h.tasks.graph, f.record())).toEqual({ kind: "none" });
      return;
    }
    expect(f.card()).toBeUndefined();
    expect(stepWayBack(f.h.tasks.graph, f.record()).kind).not.toBe("none");

    for (const [index, wait] of waits.entries()) {
      await PUT[wait].clear(f);
      await f.sweep();
      if (index < waits.length - 1) expect(f.card()).toBeUndefined();
    }
    // Every wait cleared: the same card is back, and no second step was filed.
    expect(f.card()?.id).toBe(f.cardId);
    expect(steps()).toBe(1);
  });

  it("names what brings the card back, in the order the waits hold it", async () => {
    const f = await shownStep();
    PUT["outside event"].put(f);
    expect(stepWayBack(f.h.tasks.graph, f.record())).toEqual({
      kind: "event",
      event: "a workflow run succeeds",
    });
    await PUT["outside event"].clear(f);
    PUT["linked work"].put(f);
    expect(stepWayBack(f.h.tasks.graph, f.record())).toEqual({
      kind: "work",
      work: [f.h.tasks.get("docs-fix")?.key],
    });
    await PUT["linked work"].clear(f);
    PUT.tag.put(f);
    expect(stepWayBack(f.h.tasks.graph, f.record())).toEqual({
      kind: "tag",
      tag: "^v[0-9]+\\.[0-9]+\\.[0-9]+$",
    });
  });
});
