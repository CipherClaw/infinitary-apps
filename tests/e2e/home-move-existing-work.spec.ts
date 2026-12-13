import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { startConnection } from "../../src/core/connection/connection";
import { claimLink } from "../../src/core/devices/dial";
import { JoinedHome } from "../../src/core/devices/joinedHome";
import { DevicePairing } from "../../src/core/devices/pairing";
import { CoreEventBus } from "../../src/core/events";
import { HomeRoute } from "../../src/core/helper/route";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATIONS_WORDS } from "../../src/shared/integrations";
import { placedTaskFolders } from "../../src/shared/work";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { forwardSocket } from "../helpers/socketForward";
import { endCommands } from "./commandRun";
import { abilitySwitch, BUILDER, openDevices, selectDevice } from "./deviceFixtures";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { appVersion, MACBOOK } from "./homeMoveFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot, windowShot } from "./pictures";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { pressKey } from "./windowKeys";

// A reported move left the destination listed twice and its started work on the old tunnel.
// The socket forward stands in for SSH; pairing, the move and the work file read use the real connections.
test("existing work at the SSH destination of a home move", async () => {
  test.setTimeout(300_000);
  const oldDir = scratchDir("inf-move-from-");
  const newDir = scratchDir("inf-move-to-");
  const dataDir = join(newDir, "work");
  const oldPort = await claimedPort();
  const tunnel = await forwardSocket(oldPort);
  const newPort = await claimedPort();
  const name = "Mac mini";
  const paired = new DevicePairing({
    dir: join(oldDir, "devices"),
    port: oldPort,
    interfaces: () => ({}),
  });
  const conn = startConnection({
    devices: paired,
    port: oldPort,
    dispatch: async () => {
      throw new Error("No service during pairing");
    },
    events: new CoreEventBus(),
  });
  let old: LaunchedApp | undefined,
    newer: Promise<LaunchedApp> | undefined,
    runner: HelperRun | undefined;
  try {
    const { link } = paired.invite(
      { kind: "mac", at: `127.0.0.1:${oldPort}` },
      { via: "ssh", locality: "elsewhere", remoteLogin: "builder@mini.local" },
    );
    await conn.settled();
    const grant = await claimLink(
      link,
      { kind: "mac", name, user: BUILDER },
      { target: { socket: tunnel.socket } },
    );
    const owner = new JoinedHome(dataDir);
    owner.join(grant, Date.now());
    await conn.close();
    paired.dispose();
    const task = "4e05f6a2";
    const folders = placedTaskFolders(join(dataDir, "tasks"), task, join(dataDir, "worktrees"));
    mkdirSync(folders.work, { recursive: true });
    mkdirSync(folders.evidence, { recursive: true });
    const article = join(folders.evidence, "accessibility-review.txt");
    const review = "Every settings row has a keyboard focus indicator.\n";
    writeFileSync(article, review);
    const db = openDatabase(oldDir);
    try {
      seedTask(new TaskService({ db }), {
        id: task,
        title: "Review keyboard focus in Settings",
        deviceId: grant.deviceId,
        worktreeDir: folders.work,
        sessionFile: "placed-focus-review.jsonl",
        status: "idle",
      });
    } finally {
      db.close();
    }
    old = await launchApp({
      userDataDir: oldDir,
      env: {
        ...MACBOOK,
        INFINITARY_SSH: "/usr/bin/false",
        INFINITARY_CONNECTION_LOOPBACK_PORT: String(oldPort),
      },
    });
    const route = new HomeRoute(dataDir);
    const generation = route.begin();
    route.publish(generation, {
      deviceId: grant.deviceId,
      homeKey: grant.homeKey,
      socket: tunnel.socket,
    });
    const startWorker = () => {
      const s = startHelper({
        dataDir,
        appVersion: appVersion(),
        say: () => {},
        log: () => {},
        retryMs: [100],
        homeFolder: join(newDir, "home"),
        homeMoveFree: () => 1024 ** 4,
        homeFirewall: async () => null,
        homeAddresses: () => [`127.0.0.1:${newPort}`],
        startHome: async () => {
          newer = launchSecrets({
            userDataDir: newDir,
            env: {
              INFINITARY_DEVICE_NAME: name,
              INFINITARY_CONNECTION_LOOPBACK_PORT: String(newPort),
            },
          });
          return true;
        },
      });
      if (!s.ok) throw Error(s.reason);
      return s.run;
    };
    runner = startWorker();
    await expect
      .poll(() => runner?.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");
    const before = await old.page.evaluate((id) => window.infinitary.tasks.detail(id), task);
    expect(before).toMatchObject({ status: "active" });
    await resizeWindow(old.app, old.page, { width: 1200, height: 800 });
    await openDevices(old.page);
    await selectDevice(old.page, grant.deviceId);
    await pressKey(abilitySwitch(old.page, grant.deviceId, "runs"), "Space");
    const ready = old.page.locator(`[data-home-move="${grant.deviceId}"]`);
    const now = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });
    await expect(now).toBeEnabled({ timeout: 30000 });
    await expect(ready).toContainText(m.devicesMoveDestinationSsh({ computer: name }));
    await regionShot(ready, test.info().outputPath("ready.png"));
    const exit = new Promise<void>((r) => old?.app.process().once("exit", () => r()));
    await pressKey(now, "Enter");
    await exit;
    old = undefined;
    if (!newer) throw Error("Move did not start the new home");
    const home = await newer;
    await resizeWindow(home.app, home.page, { width: 1200, height: 800 });
    route.withdraw(generation);
    await tunnel.close();
    const originalWorker = () =>
      expect
        .poll(
          () =>
            home.page.evaluate(
              async (id) =>
                (await window.infinitary.devices.list()).find((device) => device.id === id),
              grant.deviceId,
            ),
          { timeout: FIRST_CONTACT_TIMEOUT_MS },
        )
        .toMatchObject({ inReach: true, tasks: 1 });
    await originalWorker();
    // The persisted grant must also reconnect after the worker restarts, without the old forward.
    await runner.stop();
    runner = startWorker();
    await expect
      .poll(() => runner?.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");
    await originalWorker();
    const digest = await home.app.evaluate(
      async (_, read) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async ({ services }) => {
          const target = services.tasks.get(read.task)?.deviceId;
          if (!target) throw Error("The original placement is missing");
          const { id, sha256 } = (await services.workDevices.ask(target, "inf:files:snapshot", [
            { path: read.article },
          ])) as { id: string; sha256: string };
          try {
            return sha256;
          } finally {
            await services.workDevices.ask(target, "inf:files:release", [{ id }]);
          }
        }),
      { task, article },
    );
    expect(digest).toBe(createHash("sha256").update(review).digest("hex"));
    await openDevices(home.page);
    const map = home.page.locator("[data-device-topology]");
    await expect(map.locator('[data-device-select="this-mac"]')).toBeVisible();
    await expect(map.locator(`[data-device-select="${grant.deviceId}"]`)).toHaveCount(0);
    await expect(map.getByText(MACBOOK.INFINITARY_DEVICE_NAME, { exact: true })).toBeVisible();
    await regionShot(map, test.info().outputPath("map.png"));
    // Subscriptions and Integrations draw the same work inside this Mac's own section, not as
    // a second Mac mini (INF-13018, fix 1).
    await home.page.getByRole("tab", { name: "Intelligence", exact: true }).click();
    const subscriptions = home.page.locator("[data-subscriptions]");
    const own = subscriptions.locator(`[data-device-sign-ins="${grant.deviceId}"]`);
    await expect(own.locator("[data-device-no-sign-ins]")).toBeVisible({ timeout: 30_000 });
    await expect(subscriptions.locator("[data-sign-ins-home-own]")).toHaveText(
      m.settingsSubscriptionsHomeOwnPart(),
    );
    await expect(own).toContainText(m.settingsDevicesSignInsHomeWork({ who: name }));
    await expect(own.getByText(name, { exact: true })).toHaveCount(0);
    await expect(subscriptions.locator("[data-device-sign-ins]").first()).toHaveAttribute(
      "data-device-sign-ins",
      grant.deviceId,
    );
    await windowShot(home.page, test.info().outputPath("subscriptions.png"));
    await home.page.getByRole("tab", { name: INTEGRATIONS_WORDS.title }).click();
    const list = home.page.locator("[data-integrations-list]");
    const row = list.locator(`[data-device-forge-row="${grant.deviceId}"]`);
    await expect(row).toContainText(m.settingsForgeHomeWorkRole());
    await expect(list.locator(`[data-device-forge-servers="${grant.deviceId}"]`)).toHaveCount(0);
    await regionShot(list, test.info().outputPath("integrations.png"));
  } finally {
    await runner?.stop();
    await (await newer)?.close().catch(() => {});
    await old?.close().catch(() => {});
    await tunnel.close().catch(() => {});
    await conn.close().catch(() => {});
    paired.dispose();
    endCommands();
  }
});
