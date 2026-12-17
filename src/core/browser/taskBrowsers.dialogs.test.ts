import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type FakePage, flush, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { asAView } from "../askedFromAView";
import type { HostDialogAnswer } from "../host";
import { HomeBrowsers, PlacedBrowsers } from "../placed/placedBrowsers";
import { PrivateSites } from "./privateSites";

/**
 * A page's own dialogs (docs/task-browser.md, "A page's dialog"), against the
 * stand-in host. Intent: INF-14662, where a site's Next opened
 * `confirm('Are you sure you have reviewed all information?...')`, the
 * browser answered it Cancel, and the captain holding the page could not go
 * on to pay. While the captain holds the browser in a window that shows
 * dialogs, one waits for the captain's OK or Cancel; what a crewmate meets
 * stays Cancel, as it was. The host's real protocol is driven by
 * src/main/host/chrome/chromeEngine.integration.test.ts, and the view by
 * tests/e2e/task-browser-dialogs.spec.ts.
 */

const SITE = "dmca.example";
const URL = `https://${SITE}/preview`;
const CONFIRM = "Are you sure you have reviewed all information? Select OK to continue to payment.";
const POINTER = {
  kind: "pointer",
  type: "down",
  x: 10,
  y: 10,
  button: "left",
  clickCount: 1,
  modifiers: 0,
} as const;

/** A browser on the site, held by the captain from a window that shows dialogs unless `shows` is false. */
async function held(options: { shows?: boolean } = {}) {
  const h = harness();
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: URL });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  h.browsers.captainAt("t1", true, options.shows !== false);
  expect(await h.browsers.takeControl("t1", handle)).toEqual({ ok: true });
  return { ...h, browser, page, handle };
}

describe("a page's dialog while the captain holds the browser", () => {
  it("waits for the captain's OK, which the page gets, and takes no other input meanwhile", async () => {
    const { browsers, page } = await held();
    const confirm = page.dialog("confirm", CONFIRM);
    await flush();
    expect(browsers.fact("t1")).toMatchObject({
      dialog: { id: 1, kind: "confirm", site: SITE, message: CONFIRM },
    });
    expect(await browsers.captainInput("t1", POINTER)).toEqual({
      ok: false,
      text: "Answer the page's dialog first.",
    });
    expect(await browsers.captainInput("t1", { kind: "dialog", id: 1, accept: true })).toEqual({
      ok: true,
    });
    expect(await confirm.answer).toEqual({ accept: true });
    expect(browsers.fact("t1")).not.toHaveProperty("dialog");
    // The page takes the captain's input again, and an answer to the gone dialog is refused.
    expect(await browsers.captainInput("t1", POINTER)).toEqual({ ok: true });
    expect(await browsers.captainInput("t1", { kind: "dialog", id: 1, accept: true })).toEqual({
      ok: false,
      text: "The page no longer shows that dialog.",
    });
  });

  it("gives a prompt the captain's words, or the answer the page filled in", async () => {
    const { browsers, page } = await held();
    const name = page.dialog("prompt", "Your name?", "Sam");
    await flush();
    expect(browsers.fact("t1")).toMatchObject({
      dialog: { id: 1, kind: "prompt", message: "Your name?", text: "Sam" },
    });
    await browsers.captainInput("t1", { kind: "dialog", id: 1, accept: true });
    expect(await name.answer).toEqual({ accept: true, text: "Sam" });
    const again = page.dialog("prompt", "Your name?", "Sam");
    await flush();
    await browsers.captainInput("t1", { kind: "dialog", id: 2, accept: true, text: "Ada" });
    expect(await again.answer).toEqual({ accept: true, text: "Ada" });
  });

  it("is Cancel from a window that does not show it, and tells the crewmate nothing", async () => {
    const { browsers, browser, page, handle } = await held({ shows: false });
    expect(await page.dialog("confirm", CONFIRM).answer).toEqual({ accept: false });
    expect(browsers.fact("t1")).not.toHaveProperty("dialog");
    expect(await browsers.returnControl("t1", handle)).toEqual({ ok: true });
    expect((await browser.inspect({})).text).not.toContain(CONFIRM);
  });
});

describe('a page\'s dialog while the crewmate drives (docs/task-browser.md, "What a crewmate reads")', () => {
  it("is Cancel at once, and the crewmate is told", async () => {
    const { browsers, pages } = harness();
    const browser = browsers.forTask("t1");
    await browser.navigate({ url: URL });
    const page = pages[0] as FakePage;
    expect(await page.dialog("confirm", "Pay now?").answer).toEqual({ accept: false });
    expect(browsers.fact("t1")).not.toHaveProperty("dialog");
    expect((await browser.inspect({})).text).toContain('confirm "Pay now?"');
  });
});

/**
 * The window the captain uses, through the home's own browsers: a paired
 * view, such as a laptop controlling the home computer, shows the dialog
 * once it lists `browser-page-dialogs`; one that does not would leave a page
 * its dialog holds, so the dialog is Cancel as before.
 */
describe("a page's dialog for a paired view of the home", () => {
  async function home() {
    const h = harness();
    await h.browsers.forTask("t1").navigate({ url: URL });
    const there = new PlacedBrowsers({
      devices: {
        ask: async () => {
          throw new Error("No task runs on another computer here.");
        },
        onWorkDevice: () => () => {},
        version: () => undefined,
      },
      deviceOf: () => undefined,
      nameOf: () => "",
      note: () => {},
      onChange: () => {},
      onReturned: () => {},
    });
    const browsers = new HomeBrowsers(
      h.browsers,
      there,
      new PrivateSites(join(scratchDir("infinitary-private-sites-"), "sites.json")),
    );
    const handle = { session: h.browsers.session, generation: 1 };
    return { browsers, page: h.pages[0] as FakePage, handle };
  }

  it("waits for a view with the change, which answers it", async () => {
    const { browsers, page, handle } = await home();
    const view = { view: "laptop", changes: ["browser-page-dialogs"] };
    await asAView(() => browsers.takeControl("t1", handle), view);
    const confirm = page.dialog("confirm", CONFIRM);
    await flush();
    expect(browsers.fact("t1")).toMatchObject({ dialog: { id: 1, kind: "confirm" } });
    await asAView(() => browsers.captainInput("t1", { kind: "dialog", id: 1, accept: true }), view);
    expect(await confirm.answer).toEqual({ accept: true });
  });

  it("is Cancel for a view without the change, and once the captain turns to one", async () => {
    const { browsers, page, handle } = await home();
    await asAView(() => browsers.takeControl("t1", handle), { view: "laptop", changes: [] });
    expect(await page.dialog("confirm", CONFIRM).answer).toEqual({ accept: false });
    // This computer's own window shows it, until a press from the older view.
    await browsers.takeControl("t1", handle);
    const waiting = page.dialog("confirm", CONFIRM);
    await flush();
    expect(browsers.fact("t1")).toMatchObject({ dialog: { id: 1 } });
    await asAView(() => browsers.captainInput("t1", POINTER), { view: "laptop", changes: [] });
    expect(await waiting.answer).toEqual({ accept: false });
  });
});

/**
 * Formal verification, bounded check. The rule, from the captain's words
 * ("shown to them to accept or cancel, instead of being dismissed as
 * Cancel"; "leave what a crewmate may do with a dialog as it is now"): a
 * page's dialog is answered OK only by the captain's own OK on that dialog
 * while holding the browser in a window that shows it; every other dialog is
 * Cancel, a page leaving is let go, and no dialog still waits once the
 * browser leaves the captain's hands or the captain turns to a window that
 * cannot show it. Every sequence of up to `BOUND` steps below runs on the
 * real core, and each step's outcome is checked against `expected`, which
 * works the rule out on its own.
 */
const STEPS = [
  "take",
  "take-old-window",
  "return",
  "confirm",
  "prompt",
  "leave",
  "ok",
  "cancel",
  "ok-another",
  "closed",
  "press",
] as const;
type Step = (typeof STEPS)[number];
const BOUND = 4;

/** What the rule says the browser holds: who has it, whether the window shows dialogs, and the dialog waiting. */
type Model = {
  captain: boolean;
  shows: boolean;
  /** How many dialogs waited on the captain so far: the next one's number follows. */
  held: number;
  waiting?: { dialog: number; id: number; kind: "confirm" | "prompt" };
  /** Each dialog the page raised, by its order: its answer, or none while it waits. */
  answers: (HostDialogAnswer | undefined)[];
  /** The ok of each input or answer the step sent, in order. */
  results: boolean[];
};

const CANCEL = { accept: false } as const;

/** The rule's own reading of one step, worked out apart from the core. */
function expected(model: Model, step: Step): Model {
  const next: Model = {
    ...model,
    answers: [...model.answers],
    results: [],
    ...(model.waiting ? { waiting: { ...model.waiting } } : {}),
  };
  const cancelWaiting = () => {
    if (!next.waiting) return;
    next.answers[next.waiting.dialog] = CANCEL;
    delete next.waiting;
  };
  switch (step) {
    case "take":
      next.shows = true;
      next.captain = true;
      break;
    case "take-old-window":
      next.shows = false;
      cancelWaiting();
      next.captain = true;
      break;
    case "return":
      next.results.push(next.captain);
      if (next.captain) {
        cancelWaiting();
        next.captain = false;
        next.shows = false;
      }
      break;
    case "confirm":
    case "prompt":
      if (next.captain && next.shows && !next.waiting) {
        next.held += 1;
        next.waiting = { dialog: next.answers.length, id: next.held, kind: step };
        next.answers.push(undefined);
      } else next.answers.push(CANCEL);
      break;
    case "leave":
      next.answers.push({ accept: true });
      break;
    case "ok":
    case "cancel": {
      const answers = next.captain && next.waiting;
      next.results.push(Boolean(answers));
      if (next.waiting && answers) {
        next.answers[next.waiting.dialog] =
          step === "cancel"
            ? CANCEL
            : next.waiting.kind === "prompt"
              ? { accept: true, text: "Ada" }
              : { accept: true };
        delete next.waiting;
      }
      break;
    }
    case "ok-another":
      next.results.push(false);
      break;
    case "closed": {
      const last = next.answers.length - 1;
      if (next.waiting?.dialog === last) cancelWaiting();
      break;
    }
    case "press":
      next.shows = true;
      next.results.push(next.captain && !next.waiting);
      break;
  }
  return next;
}

function* sequences(bound: number): Generator<Step[]> {
  if (bound === 0) return;
  for (const step of STEPS) {
    yield [step];
    for (const rest of sequences(bound - 1)) yield [step, ...rest];
  }
}

/** Runs one sequence on the real core and fails at the first step whose outcome the rule does not give. */
async function check(steps: readonly Step[]): Promise<void> {
  const h = harness();
  await h.browsers.forTask("t1").navigate({ url: URL });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  const raised: { end: () => void; settled?: HostDialogAnswer }[] = [];
  let model: Model = { captain: false, shows: false, held: 0, answers: [], results: [] };
  for (const [at, step] of steps.entries()) {
    const results: boolean[] = [];
    const want = expected(model, step);
    switch (step) {
      case "take":
      case "take-old-window":
        h.browsers.captainAt("t1", true, step === "take");
        await h.browsers.takeControl("t1", handle);
        break;
      case "return":
        results.push((await h.browsers.returnControl("t1", handle)).ok);
        break;
      case "confirm":
      case "prompt":
      case "leave": {
        const kind = step === "leave" ? "beforeunload" : step;
        const dialog = page.dialog(kind, "Sure?", "Sam");
        const entry: (typeof raised)[number] = { end: dialog.end };
        void dialog.answer.then((answer) => {
          entry.settled = answer;
        });
        raised.push(entry);
        break;
      }
      case "ok":
      case "cancel": {
        const id = model.waiting?.id ?? Math.max(1, model.held);
        const input = { kind: "dialog", id, accept: step === "ok", text: "Ada" } as const;
        results.push((await h.browsers.captainInput("t1", input)).ok);
        break;
      }
      case "ok-another": {
        // A number no dialog has had yet: the captain's answer names the dialog it means.
        const id = (model.waiting?.id ?? model.held) + 1;
        results.push(
          (await h.browsers.captainInput("t1", { kind: "dialog", id, accept: true })).ok,
        );
        break;
      }
      case "closed":
        raised.at(-1)?.end();
        break;
      case "press":
        h.browsers.captainAt("t1", true, true);
        results.push((await h.browsers.captainInput("t1", POINTER)).ok);
        break;
    }
    await flush();
    const where = `${steps.join(", ")} (step ${at + 1})`;
    expect(results, where).toEqual(want.results);
    expect(
      raised.map((entry) => entry.settled),
      where,
    ).toEqual(want.answers);
    const fact = h.browsers.fact("t1");
    const shown = fact?.state === "open" ? fact.dialog : undefined;
    expect(shown && { id: shown.id, kind: shown.kind }, where).toEqual(
      want.waiting && { id: want.waiting.id, kind: want.waiting.kind },
    );
    model = want;
  }
}

describe("who answers a page's dialog (bounded check)", () => {
  it(`answers every sequence of up to ${BOUND} steps as the rule says`, async () => {
    let checked = 0;
    for (const steps of sequences(BOUND)) {
      await check(steps);
      checked += 1;
    }
    // Every sequence of 1 to 4 of the 11 steps: 11 + 121 + 1,331 + 14,641.
    expect(checked).toBe(16_104);
  }, 120_000);
});
