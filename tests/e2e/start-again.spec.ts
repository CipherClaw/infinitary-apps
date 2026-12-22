import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, test } from "@playwright/test";
import { initOverflowDir, type MessageFile, withPastedFiles } from "../../src/core/overflow";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { crewLines, crewmateView } from "./crewmateTab";
import { launchApp } from "./launch";
import { atRest, resizeWindow } from "./layout";
import { windowShot } from "./pictures";
import {
  expandDock,
  nowFrame,
  nowRow,
  openRecord,
  recordBarButton,
  recordCard,
  recordTab,
} from "./rails";
import { focusOn, pressKey, untilFocused } from "./windowKeys";

test("keyboard Start again carries the usable attachment, moves waits and leaves dropped work closed", async () => {
  // The stale-path fix preserves the file's read-first instruction, not its old location.
  const userDataDir = scratchDir("infinitary-start-again-");
  initOverflowDir(scratchDir("infinitary-start-again-attachments-"));
  const content =
    "Entry 42: Harbour chart\nKeep the western approach off the chart until it is surveyed.\n";
  const instruction =
    "Read the attached survey notes first. Use /Volumes/Survey archive/charts for the chart sources.";
  const fileName = "survey-notes.txt";
  const messageFiles: MessageFile[] = [];
  const submitted = withPastedFiles(instruction, [{ name: fileName, text: content }], messageFiles);
  const attachment = messageFiles[0];
  if (!attachment) throw new Error("No retained survey attachment");
  const obsoletePath = `/Volumes/Retired data/Infinitary/overflow/${basename(attachment.path)}`;
  const userWords = submitted.replace(attachment.path, obsoletePath);
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const old = seedTask(tasks, {
    id: "dropped-chart",
    title: "Finish the harbour chart",
    status: "cancelled",
    intent: { goal: "The harbour chart is ready to share.", userWords },
  });
  tasks.capture.openAsk({ id: "harbour-survey", text: submitted, messageFiles });
  tasks.capture.attachAsk("harbour-survey", old.id, "tool:create_task");
  tasks.placement.markWorkspaceRemoved(old.id);
  const waiter = seedTask(tasks, {
    id: "share-chart",
    title: "Share the chart",
    status: "queued",
    startPolicy: "on-request",
  });
  tasks.graph.link(old.id, waiter.id, "blocks", "host");
  db.close();
  const app = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page } = app;
    await expandDock(page, "now");
    await expect(nowFrame(page).locator('[data-now-group="backlog"]')).toBeVisible();
    const search = page
      .locator('[data-side-panel="now"]')
      .getByRole("button", { name: "Search tasks" });
    await pressKey(search, "Enter");
    await nowFrame(page).locator("[data-now-query]").fill(old.key);
    const row = nowRow(page, old.key);
    await focusOn(row);
    await untilFocused(row);
    await page.keyboard.press("Enter");
    await expect(recordCard(page)).toHaveAttribute("data-task-record", old.id);
    await focusOn(recordCard(page).getByRole("button", { name: "Hide", exact: true }));
    const next = recordBarButton(page, "next");
    for (let count = 0; count < 12; count++) {
      await page.keyboard.press("Tab");
      if (await next.evaluate((element) => element === document.activeElement)) break;
    }
    await expect(next).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(recordCard(page)).toHaveCount(0);
    const readOld = () => page.evaluate((id) => window.infinitary.tasks.detail(id), old.id);
    await expect.poll(async () => (await readOld()).replacedBy).toBeTruthy();
    const dropped = await readOld();
    expect(dropped.status).toBe("dropped");
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const freshId = board.links.find(
      (link) => link.fromId === old.id && link.type === "replaced-by",
    )?.toId;
    if (!freshId) throw new Error("No replacement task");
    const readFresh = () => page.evaluate((id) => window.infinitary.tasks.detail(id), freshId);
    await expect.poll(async () => (await readFresh()).status).toBe("active");
    const readBrief = async () =>
      (await readFresh()).events.find((event) => event.kind === "briefed")?.text ?? "";
    await expect.poll(readBrief).toContain(`Attached file ${fileName}:`);
    const brief = await readBrief();
    const fresh = await readFresh();
    await test
      .info()
      .attach("served-replacement-brief", { body: brief, contentType: "text/plain" });
    await resizeWindow(app.app, page, { width: 1200, height: 850 });
    await nowFrame(page).locator("[data-now-query]").fill(fresh.key);
    await openRecord(page, fresh.key, fresh.id);
    await recordTab(page, "crewmate").click();
    const briefRow = crewLines(crewmateView(page, fresh.id), "brief");
    const openBrief = briefRow.locator("[data-crew-fold]");
    await openBrief.click();
    await expect(openBrief).toHaveAttribute("aria-expanded", "true");
    await atRest(briefRow);
    await briefRow.evaluate((row) => row.scrollIntoView({ block: "start" }));
    await windowShot(page, test.info().outputPath("replacement-brief.png"));
    const delivery = brief
      .split("\n")
      .find((line) => line.startsWith(`Attached file ${fileName}: `));
    const handedPath = delivery
      ?.slice(`Attached file ${fileName}: `.length)
      .split(" (the full copy")[0];
    if (!handedPath) throw new Error("Replacement brief did not name the delivered survey notes");
    expect(handedPath).not.toBe(attachment.path);
    expect(readFileSync(handedPath, "utf8")).toBe(content);
    expect(brief).toContain(instruction);
    expect(brief).not.toContain(obsoletePath);
    expect(brief).toContain(`full text: ${handedPath}`);
    expect(fresh.id).not.toBe(old.id);
    expect(fresh.goal).toBe(old.goal);
    const waiting = await page.evaluate((id) => window.infinitary.tasks.detail(id), waiter.id);
    expect(waiting.blockedBy).toContain(fresh.key);
    expect(waiting.blockedBy).not.toContain(old.key);
    expect(dropped.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          actor: "captain",
          data: expect.objectContaining({ via: "task-card", startAgain: fresh.key }),
        }),
      ]),
    );
    const before = dropped.events;
    const refused = await page.evaluate(
      (id) => window.infinitary.task.run(id, "start-again"),
      old.id,
    );
    expect(refused.ok).toBe(false);
    expect((await readOld()).events).toEqual(before);
    console.info(
      "Start again persisted result",
      JSON.stringify({
        predecessor: { key: dropped.key, status: dropped.status, replacedBy: dropped.replacedBy },
        replacement: { key: fresh.key, status: fresh.status, goal: fresh.goal },
        waiter: { key: waiting.key, blockedBy: waiting.blockedBy },
        attachment: {
          deliveredName: basename(handedPath),
          deliveredContent: readFileSync(handedPath, "utf8"),
          obsoletePathRemoved: !brief.includes(obsoletePath),
          instructionPreserved: brief.includes(instruction),
        },
        duplicateRefusal: refused,
        historyUnchangedAfterRefusal: true,
      }),
    );
    await test.info().attach("replacement-and-wait", {
      body: JSON.stringify({ dropped, fresh, waiting, refused }, null, 2),
      contentType: "application/json",
    });
  } finally {
    await app.close();
  }
});
