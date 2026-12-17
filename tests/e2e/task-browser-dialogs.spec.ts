import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import type { TaskDetail } from "@shared/tasks";
import * as m from "../../src/shared/i18n/messages.generated";
import { RETURN_CONTROL_LABEL, TAKE_CONTROL_LABEL } from "../../src/shared/taskBrowser";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { expandDock, expectRecordBody, pressRow, recordCard, taskFact } from "./rails";
import { TASK_BROWSER_TAKE_MARKER, taskBrowserJourneys } from "./scenarios/taskBrowserJourneys";
import {
  clickOnPage,
  closeSite,
  pageSays,
  stopTaskBrowsers,
  browserView as view,
} from "./taskBrowser";

/**
 * A page's dialog while the captain holds a task's browser
 * (docs/task-browser.md, "A page's dialog"), on the built-in engine.
 * Intent: INF-14662, where a site's Next opened a confirm the browser
 * answered Cancel, so the captain holding the page could not go on to pay;
 * the dialog is now shown to the captain to accept or cancel, by keys too.
 *
 * The promised result: the captain's press on the page's Next shows its
 * confirm over the page, Enter is OK and the page goes on, Escape is Cancel
 * and the page stays, an alert shows OK alone, and Return control answers a
 * dialog still waiting Cancel. The data is one page this Mac serves on a
 * loopback port; the completion signal is the page's own words, read only
 * once no dialog holds it, since a page a dialog holds runs no script. It
 * needs no Mac and shares nothing but the hermetic launcher's throwaway home.
 * The crewmate is the take journey's script, which waits on the page until
 * the captain takes it.
 */

const CONFIRM =
  "Are you sure you have reviewed all information? Select OK to continue to payment, or Cancel to stay on this page.";

const PAGE = `<!doctype html><html><head><title>Registration preview</title>
<style>body{font:40px sans-serif;padding:24px}button{font:inherit;margin:6px}</style></head><body>
<h1>Registration preview</h1>
<p><button id="next">Next</button> <button id="saved">Save</button></p>
<p id="said">Not answered yet</p>
<script>
const say = (words) => { document.getElementById('said').textContent = words; };
document.getElementById('next').addEventListener('click', () => {
  say(confirm(${JSON.stringify(CONFIRM)}) ? 'Confirmed: continuing to payment' : 'Not confirmed: the page stays');
});
document.getElementById('saved').addEventListener('click', () => {
  alert('Your draft is saved.');
  say('Alert closed');
});
</script></body></html>`;

test("a page's dialog shows the captain holding the page, who answers it by keys", async () => {
  test.setTimeout(180_000);
  const launched = await launchApp({ withMockProvider: true, scenarios: [taskBrowserJourneys] });
  const { page, app } = launched;
  const site = createServer((request, response) => {
    // The take journey's crewmate waits for words this page never says.
    if (request.url === "/ready") {
      response.end("no");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const port = (site.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}/`;
  const siteName = `127.0.0.1:${port}`;
  const title = `${TASK_BROWSER_TAKE_MARKER}${url} open`;
  const detail = async (): Promise<TaskDetail> =>
    page.evaluate(async (wanted) => {
      const row = (await window.infinitary.tasks.board()).tasks.find((t) => t.title === wanted);
      return (row ? await window.infinitary.tasks.detail(row.id) : null) as TaskDetail;
    }, title);
  // Playwright's own connection to every window of the app, the built-in
  // engine's hidden page among them, answers Cancel to a dialog no listener
  // hears; a listener that leaves it alone leaves it to the app.
  app.context().on("dialog", () => undefined);
  try {
    await resizeWindow(app, page, { width: 1280, height: 900 });
    const task = await test.step("the captain takes a task's browser on the page", async () => {
      await promptInput(page).fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await promptInput(page).press("Enter");
      await expect
        .poll(async () => (await detail().catch(() => null))?.browser, { timeout: 60_000 })
        .toMatchObject({ state: "open" });
      const opened = await detail();
      await expandDock(page, "now");
      await pressRow(page, opened.key);
      await expectRecordBody(page);
      await taskFact(recordCard(page), "browser").locator("[data-browser-open]").click();
      await view(page, opened.id)
        .locator("[data-browser-chrome]")
        .getByRole("button", { name: TAKE_CONTROL_LABEL })
        .click();
      await expect(view(page, opened.id)).toHaveAttribute("data-browser-state", "captain", {
        timeout: 30_000,
      });
      return opened;
    });
    const shown = view(page, task.id);
    const dialog = shown.getByRole("dialog", { name: m.cardBrowserDialogSays({ site: siteName }) });

    await test.step("the page's confirm shows over the page, and Enter is OK", async () => {
      await clickOnPage(app, page, task.id, url, "next");
      await expect(dialog).toHaveAttribute("data-browser-dialog", "confirm");
      await expect(dialog.locator("[data-browser-dialog-message]")).toHaveText(CONFIRM);
      // Focus came from the page to OK, so the key answers it.
      await expect(dialog.getByRole("button", { name: m.cardBrowserDialogOk() })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => pageSays(app, url, "said")).toBe("Confirmed: continuing to payment");
    });

    await test.step("Escape is Cancel, and the page stays", async () => {
      await clickOnPage(app, page, task.id, url, "next");
      await expect(dialog).toHaveAttribute("data-browser-dialog", "confirm");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => pageSays(app, url, "said")).toBe("Not confirmed: the page stays");
      // Focus went back to the page, which takes the captain's keys again.
      await expect(shown.locator("[data-browser-page]")).toBeFocused();
    });

    await test.step("an alert shows OK alone", async () => {
      await clickOnPage(app, page, task.id, url, "saved");
      await expect(dialog).toHaveAttribute("data-browser-dialog", "alert");
      await expect(dialog.getByRole("button", { name: m.cardBrowserDialogCancel() })).toHaveCount(
        0,
      );
      await dialog.getByRole("button", { name: m.cardBrowserDialogOk() }).click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => pageSays(app, url, "said")).toBe("Alert closed");
    });

    await test.step("Return control answers a waiting dialog Cancel", async () => {
      await clickOnPage(app, page, task.id, url, "next");
      await expect(dialog).toHaveAttribute("data-browser-dialog", "confirm");
      await shown
        .locator("[data-browser-chrome]")
        .getByRole("button", { name: RETURN_CONTROL_LABEL })
        .click();
      await expect(shown).not.toHaveAttribute("data-browser-state", "captain");
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => pageSays(app, url, "said")).toBe("Not confirmed: the page stays");
    });
  } finally {
    await stopTaskBrowsers(page);
    await closeSite(site);
    await launched.close();
  }
});
