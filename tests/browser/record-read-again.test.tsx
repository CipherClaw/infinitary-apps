import type { ThisMac } from "@shared/thisMac";
import { beforeAll, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { type FakeBridge, fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A task's record whose read the link to the first mate's computer refused
 * (issue #1487: its header read Loading for good, and a board push or
 * opening it again was the only way on). The header says the record could
 * not be read, with Try again, and the record comes by itself once the link
 * is back.
 */

const controlling = (contact: "in-reach" | "lost", linkBack?: number): ThisMac => ({
  role: "view",
  name: "Mac mini",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact,
  readOnly: null,
  heardAt: Date.now(),
  caughtUp: 0,
  ...(linkBack ? { linkBack } : {}),
});

const words = (slot: string) =>
  document.querySelector(`[data-record-chrome] [data-record-${slot}]`)?.textContent;
const title = () => document.querySelector("[data-record-title]")?.textContent;
const tryAgain = () => document.querySelector<HTMLButtonElement>("[data-record-read-again]");

let bridge: FakeBridge;
/** Whether the link carries a record's read now, and how many it was asked. */
let carries = true;
let asked = 0;

beforeAll(async () => {
  const home = subscribed(await seededHome());
  bridge = fakeBridge(home);
  const detailOf = home["inf:tasks:detail"];
  if (typeof detailOf !== "function") throw new Error("the seeded home answers its tasks' records");
  bridge.answer("inf:devices:this-mac", controlling("in-reach"));
  bridge.answer("inf:tasks:detail", (...request) => {
    asked += 1;
    if (carries) return detailOf(...request);
    return Promise.reject(new Error("The connection to the other Mac went mid-request."));
  });
  await openSize();
  await openWindow(bridge);
});

async function openRefused(taskId: string): Promise<void> {
  carries = false;
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openRecord(taskId);
  await expect.poll(() => words("unread")).toBe("This record could not be read.");
  expect(words("status")).toBe("Not loaded");
}

/** Reaches Try again with Tab from the card area, as a person with no pointer does. */
async function tabToTryAgain(): Promise<void> {
  document.querySelector<HTMLElement>("[data-stage]")?.focus();
  for (let stops = 0; document.activeElement !== tryAgain(); stops += 1) {
    if (stops > 40) throw new Error("Tab never reached Try again");
    await userEvent.tab();
  }
}

test("a refused record is read again by Try again, from the keyboard, as often as it is pressed", async () => {
  await openRefused("chart-harbour");

  const before = asked;
  await tabToTryAgain();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => asked).toBeGreaterThan(before);
  // Refused again, the button takes the next press where the last one left off.
  await expect.poll(() => tryAgain()?.disabled).toBe(false);
  await expect.poll(() => document.activeElement === tryAgain()).toBe(true);
  expect(words("status")).toBe("Not loaded");

  carries = true;
  await userEvent.keyboard("{Enter}");
  await expect.poll(title).toBe("Chart the harbour");
  expect(tryAgain()).toBeNull();
});

test("a refused record is read by itself once the link is back, with nothing else changed", async () => {
  await openRefused("sound-channel");
  bridge.push("inf:devices:this-mac", controlling("lost"));

  carries = true;
  bridge.push("inf:devices:this-mac", controlling("in-reach", 1));
  await expect.poll(title).toBe("Sound the channel");
  expect(words("unread")).toBeUndefined();
});
