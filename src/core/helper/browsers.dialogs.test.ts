import { join } from "node:path";
import { PROTOCOL_VERSION } from "@shared/ipc";
import type { TaskBrowserFact } from "@shared/taskBrowser";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FakePage, flush } from "../../../tests/helpers/taskBrowserStandIn";
import { asAView } from "../askedFromAView";
import { PlacedBrowsers } from "../placed/placedBrowsers";
import { ComputerBrowsers } from "./browsers";

/**
 * A page's dialog on a computer that runs work, heard and answered at the
 * home (docs/task-browser.md, "A page's dialog" and "On another computer").
 * Intent: INF-14662, the captain's own OK on a site's confirm, from every
 * window that can hold a task's browser; the home says with each take and
 * input whether the captain's window shows a dialog, and a computer without
 * `browser-page-dialogs` is sent nothing of it.
 */

const URL = "https://dmca.example/preview";
const opened: ComputerBrowsers[] = [];

afterEach(() => {
  for (const browsers of opened.splice(0)) browsers.closeAll();
});

/** The home's view of a computer whose task browser it reaches, wired to that computer's own browsers. */
async function wired(changes: string[]) {
  const dir = scratchDir("infinitary-work-dialogs-");
  const pages: FakePage[] = [];
  let computer: ComputerBrowsers | undefined;
  const home = new PlacedBrowsers({
    devices: {
      ask: async (_device, channel, args) => computer?.answer(channel, args),
      onWorkDevice: () => () => {},
      version: () => ({ contract: PROTOCOL_VERSION, takesWork: true, changes }),
    },
    deviceOf: () => "work",
    nameOf: () => "Work computer",
    note: () => {},
    onChange: () => {},
    onReturned: () => {},
    log: () => {},
  });
  computer = await ComputerBrowsers.open({
    host: {
      open: async (input) => {
        const page = new FakePage(input);
        pages.push(page);
        return page;
      },
    },
    spawner: {
      spawn: () => {
        throw new Error("No command runs on this computer here.");
      },
    },
    binDir: join(dir, "bin"),
    version: "9.9.9-test",
    keysDir: join(dir, "task-channel"),
    evidenceDir: (task) => join(dir, task, "evidence"),
    taskFolder: (task) => join(dir, task),
    heldTasks: () => ["t1"],
    tell: async (channel, args) => {
      if (channel !== "inf:work:browser") return;
      const [{ task, fact }] = args as [{ task: string; fact: TaskBrowserFact | null }];
      home.heardFact("work", task, fact);
    },
    ask: async () => undefined,
    homeChanges: () => changes,
    log: () => {},
  });
  opened.push(computer);
  await computer.browsers.forTask("t1").navigate({ url: URL });
  await flush();
  const fact = home.fact("t1");
  if (fact?.state !== "open" || fact.session === undefined || fact.generation === undefined) {
    throw new Error("the page did not open on that computer");
  }
  const handle = { session: fact.session, generation: fact.generation };
  return { home, page: pages[0] as FakePage, handle };
}

describe("a page's dialog on a computer that runs work", () => {
  it("waits for the captain's OK at the home, which that computer's page gets", async () => {
    const { home, page, handle } = await wired(["browser-page-dialogs"]);
    expect(await home.takeControl("t1", handle)).toEqual({ ok: true });
    const confirm = page.dialog("confirm", "Pay now?");
    await flush();
    expect(home.fact("t1")).toMatchObject({
      dialog: { id: 1, kind: "confirm", site: "dmca.example", message: "Pay now?" },
    });
    expect(await home.captainInput("t1", { kind: "dialog", id: 1, accept: true })).toEqual({
      ok: true,
    });
    expect(await confirm.answer).toEqual({ accept: true });
  });

  it("waits for a paired view with the change, and is Cancel for one without it", async () => {
    const { home, page, handle } = await wired(["browser-page-dialogs"]);
    await asAView(() => home.takeControl("t1", handle), {
      view: "laptop",
      changes: ["browser-page-dialogs"],
    });
    const shown = page.dialog("confirm", "Pay now?");
    await flush();
    expect(home.fact("t1")).toMatchObject({ dialog: { id: 1 } });
    await asAView(() => home.captainInput("t1", { kind: "dialog", id: 1, accept: false }), {
      view: "laptop",
      changes: ["browser-page-dialogs"],
    });
    expect(await shown.answer).toEqual({ accept: false });
    await asAView(() => home.takeControl("t1", handle), { view: "laptop", changes: [] });
    expect(await page.dialog("confirm", "Pay now?").answer).toEqual({ accept: false });
  });

  it("sends nothing of it to a computer without the change, whose page has Cancel", async () => {
    const { home, page, handle } = await wired([]);
    expect(await home.takeControl("t1", handle)).toEqual({ ok: true });
    expect(await page.dialog("confirm", "Pay now?").answer).toEqual({ accept: false });
    expect(await home.captainInput("t1", { kind: "dialog", id: 1, accept: true })).toEqual({
      ok: false,
      text: "The page no longer shows that dialog.",
    });
  });
});
