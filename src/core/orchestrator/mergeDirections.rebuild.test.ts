import { expect, it } from "vitest";
import {
  approvalOf,
  branchOf,
  home,
  LEGEND,
  PARSER,
  REPO,
} from "../../../tests/helpers/ownBatchesHome";
import { renderWake } from "./wakes";

// A fresh offer at the rebuilt head must re-enter the batch; a previous instruction is not a permanent hold.
it("admits the fresh project decision after the task was told to rebuild", async () => {
  const at = home();
  at.repos.recordBatch(REPO, {
    ...at.record(),
    rebuilds: [
      {
        taskId: LEGEND.id,
        head: PARSER.head,
        on: PARSER.head,
        branch: branchOf(PARSER),
        members: [{ taskId: PARSER.id, head: PARSER.head }],
        at: 2,
      },
    ],
  });
  at.approve(LEGEND, approvalOf(LEGEND, { issuer: "autonomy", questionHead: LEGEND.head }));
  await at.pass();
  expect([...at.record().line, ...(at.record().open?.members ?? [])].map((m) => m.head)).toContain(
    LEGEND.head,
  );
});

// The merge-offer rule binds even the project fallback to the offered commit.
it("a stopped or returned version calls for a fresh offer rather than carrying approval", () => {
  for (const facts of [
    {
      kind: "kept-merge-stopped",
      issuer: "autonomy",
      head: LEGEND.head,
      wait: "repair",
      place: "GitHub",
      text: "Branch advanced",
      exactOffer: true,
    },
    {
      kind: "batch-sent-back",
      head: LEGEND.head,
      reason: "Checks failed",
      failed: ["integration"],
      approval: "A new commit needs a new merge offer.",
      exactOffer: true,
    },
  ] as const) {
    const words = renderWake({
      facts: facts.kind === "batch-sent-back" ? { ...facts, failed: [...facts.failed] } : facts,
    });
    expect(words).toContain("new merge offer");
    expect(words).not.toContain("impact none");
  }
});
