import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { BackgroundContext } from "./background";
import { canKeepPackageCopy } from "./packageCopy";
import { keptCopyRefusedPath } from "./updateTrial";

const probe = vi.hoisted(() => ({ runs: 0 }));
// The probe passes as it does inside the package's own AppArmor profile, on
// any system that runs the test.
vi.mock("node:child_process", async (actual) => {
  const childProcess = await actual<typeof import("node:child_process")>();
  return {
    ...childProcess,
    execFile: (...args: unknown[]) => {
      probe.runs += 1;
      const done = args.at(-1) as (error: Error | null) => void;
      done(null);
    },
  };
});

afterEach(() => {
  probe.runs = 0;
});

function packageComputer(): BackgroundContext {
  const sys = scratchDir("infinitary-package-systemd-");
  const systemctl = join(sys, "systemctl");
  writeFileSync(systemctl, "#!/bin/sh\n", { mode: 0o700 });
  writeFileSync(join(sys, "systemd-run"), "#!/bin/sh\n", { mode: 0o700 });
  return {
    flavor: "release",
    dataDir: scratchDir("infinitary-package-work-"),
    uid: 1000,
    homeDir: sys,
    configHome: sys,
    runtime: () => "systemd",
    systemctl: Object.assign(
      async (args: readonly string[]) => ({
        ok: true,
        output: args.includes("show") ? "active" : "",
      }),
      { program: systemctl },
    ),
  };
}

const service = { label: "infinitary-work.service", file: "/nonexistent/infinitary-work.service" };

it("keeps no copy again on a computer whose kept copy lost its sandbox there", async () => {
  const context = packageComputer();
  expect(await canKeepPackageCopy(context, service)).toBe(true);
  expect(probe.runs).toBe(1);

  const note = keptCopyRefusedPath(context.dataDir);
  mkdirSync(dirname(note), { recursive: true });
  writeFileSync(note, "");
  expect(await canKeepPackageCopy(context, service)).toBe(false);
  expect(probe.runs).toBe(1);
});
