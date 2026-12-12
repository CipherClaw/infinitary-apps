import { expect, it } from "vitest";
import {
  approvalOf,
  branchOf,
  EXPORT,
  home,
  LEGEND,
  PARSER,
  REPO,
} from "../../../tests/helpers/ownBatchesHome";
import type { BatchesOptions } from "../batches/batches";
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
it("a stopped version calls for a fresh offer rather than carrying approval", () => {
  const words = renderWake({
    facts: {
      kind: "kept-merge-stopped",
      issuer: "autonomy",
      head: LEGEND.head,
      wait: "repair",
      place: "GitHub",
      text: "Branch advanced",
      exactOffer: true,
    },
  });
  expect(words).toContain("new merge offer");
  expect(words).not.toContain("impact none");
});

// The same exact-head rule reaches both batch recovery wakes, not just the merge gate.
it("enqueues fresh-offer guidance for a rebuild and a sent-back project decision", async () => {
  const at = home();
  at.approve(PARSER);
  at.approve(EXPORT, approvalOf(EXPORT, { issuer: "autonomy", questionHead: EXPORT.head }));
  await at.pass();
  at.approve(LEGEND, approvalOf(LEGEND, { issuer: "autonomy", questionHead: LEGEND.head }));
  const open = at.record().open!;
  const { rebuild } = (at.batches() as unknown as { options: BatchesOptions }).options;
  rebuild?.({
    change: { taskId: LEGEND.id, head: LEGEND.head },
    reason: "Clashes with the date parser",
    told: {
      taskId: LEGEND.id,
      head: LEGEND.head,
      branch: open.branch,
      on: open.head,
      members: open.members.map(({ taskId, head }) => ({ taskId, head })),
      at: 2,
    },
    open,
    carries: open.members.map(({ taskId, title }) => ({ taskId, title })),
  });
  at.forge.report([{ name: "integration", state: "failure" }]);
  await at.pass();
  await at.batches().answer(REPO, {
    action: "send-back",
    head: open.head,
    changes: [{ taskId: EXPORT.id, reason: "The exported date loses its time zone" }],
  });
  for (const [kind, change] of [
    ["batch-rebuild", LEGEND],
    ["batch-sent-back", EXPORT],
  ] as const) {
    const wake = at.heard.steered.find(
      (e) => e.taskId === change.id && e.wake.facts.kind === kind,
    )?.wake;
    expect(wake?.facts).toMatchObject({ kind, head: change.head, exactOffer: true });
    const words = renderWake(wake!);
    expect(words).toContain("new merge offer");
    expect(words).not.toContain("impact none");
  }
});
