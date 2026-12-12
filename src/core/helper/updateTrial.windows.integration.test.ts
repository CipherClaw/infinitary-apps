import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { checkOrder, everyOrder } from "../../../tests/helpers/trialOrders";
import { windowsWatcherScript } from "./updateTrial";
import { startOutsideTask, unpackWindowsCopy, windowsCopiesOf } from "./windowsCopy";

/**
 * A Windows PC's own copy under the real Windows (INF-12171's plan, "Give the
 * Windows work its own copy, as on a Mac"; docs/helper.md, "A Windows PC's
 * own copy"), run by windows.yml's build job: the PowerShell watcher in
 * every order of the trial's actors (`tests/helpers/trialOrders.ts`, the rule
 * `updateTrialOrders.test.ts` states), a copy unpacked by Windows' own
 * tar.exe into an owner-only folder, and a script started outside the
 * starting program. It writes only throwaway folders under the runner
 * account's temporary folder.
 */

const SYSTEM32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const POWERSHELL = join(SYSTEM32, "WindowsPowerShell", "v1.0", "powershell.exe");

function powerShellFile(script: string): string {
  const file = join(scratchDir("watcher-part-"), "part.ps1");
  writeFileSync(file, script);
  return file;
}

const windows = {
  script: windowsWatcherScript,
  run: (part: string, claim: boolean) => {
    const file = powerShellFile(claim ? `${part}\nWrite-Output claimed` : part);
    const ran = spawnSync(
      POWERSHELL,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file],
      { encoding: "utf8" },
    );
    return ran.stdout.includes("claimed");
  },
  command: (file: string) => [
    POWERSHELL,
    "-NoProfile",
    "-Command",
    `Add-Content -LiteralPath '${file}' -Value ran`,
  ],
  nothing: [join(SYSTEM32, "cmd.exe"), "/c", "rem"],
};

describe.runIf(process.platform === "win32")("a Windows PC's own copy under Windows", () => {
  const all = everyOrder();

  it("runs every order of the three actors", () => {
    expect(all).toHaveLength(23);
  });

  for (const order of all)
    it(
      `exactly one decides, with the PowerShell watcher: ${order.join(", ")}`,
      () => checkOrder(order, windows),
      60_000,
    );

  it("unpacks a zip with Windows' own tar.exe into an owner-only folder of its own", async () => {
    const localAppData = scratchDir("local-app-data-");
    const copies = windowsCopiesOf({ ...process.env, LOCALAPPDATA: localAppData });
    if (!copies) throw new Error("No local app data folder.");
    const from = scratchDir("windows-zip-");
    writeFileSync(join(from, "Infinitary.exe"), "Infinitary 0.1.29\n");
    mkdirSync(join(from, "resources"));
    writeFileSync(join(from, "resources", "app.asar"), "app\n");
    const zip = join(scratchDir("windows-zip-out-"), "Infinitary.zip");
    execFileSync(copies.tar, ["-a", "-c", "-f", zip, "-C", from, "Infinitary.exe", "resources"]);

    const exe = await unpackWindowsCopy(copies, "dev", join(scratchDir("work-"), "work"), zip);

    expect(dirname(dirname(exe))).toBe(join(localAppData, "InfinitaryWorkDev"));
    expect(readFileSync(exe, "utf8")).toBe("Infinitary 0.1.29\n");
    expect(existsSync(join(dirname(exe), "resources", "app.asar"))).toBe(true);
  }, 60_000);

  it("starts a script outside the program that asked, which runs on after it", async () => {
    const mark = join(scratchDir("outside-"), "ran.txt");
    const started = await startOutsideTask(
      POWERSHELL,
      `Set-Content -LiteralPath '${mark}' -Value outside`,
    );
    expect(started).toBe(true);
    await expect.poll(() => existsSync(mark), { timeout: 30_000 }).toBe(true);
    expect(readFileSync(mark, "utf8").trim()).toBe("outside");
  }, 60_000);
});
