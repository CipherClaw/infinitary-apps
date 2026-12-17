import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as platform from "../platform";
import { taskStopsCommand } from "../tasks/taskStops";
import { isMachineProgram, machineFilesFromLsof } from "./machinePrograms";
import { machineNames, machineOwners, type TaskTies, tieMachine } from "./machineTies";
import type { ProcessPass } from "./processResources";
import { ResourceSampler } from "./resourceSampler";

/**
 * INF-14672 (finding 2 of INF-13309, from SCR-911): a Linux container or
 * virtual machine a task started counts as that task's memory, known by its
 * registered stop, its name or its task folder. A machine several tasks tie
 * stays shared, and one no task ties stays unclaimed.
 */

const HOME = "/Users/me";
const CONTAINERS = `${HOME}/Library/Application Support/com.apple.container/containers`;

/**
 * Fixture: `lsof -a -u <uid> -c '/^com\.apple\.Virtualization\.Virtua/' -F pn`
 * on a Mac running one tart virtual machine with a shared folder, home folder renamed.
 */
const TART_LSOF = `p22042
n/
n/System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine
n/private/var/db/timezone/tz/2026f.1.0/icutz/icutz44l.dat
n${HOME}/.tart/vms/runner-up-mini-vm1/nvram.bin
n${HOME}/.local/state/runner-up/agent/places/mini-vm1/share
n/private/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/AVPLocks/1a7213d72d7cd32e61c90d8f541eec3417d42053.AVPLock
n${HOME}/.tart/vms/runner-up-mini-vm1/disk.img
n->0x1c0cf2c1d6f6a7e3
`;

/**
 * Fixture: SCR-910's reading of INF-1361's two Apple container machines, and
 * the stop INF-1361 registered when it started the container service.
 */
const PROOF_VM = [`${CONTAINERS}/infinitary-systemd-proof/rootfs.ext4`];
const BUILDER_VM = [`${CONTAINERS}/buildkit/rootfs.ext4`];
const INF_1361: TaskTies = {
  taskId: "018aeb98",
  key: "INF-1361",
  prefixes: [`${HOME}/Library/Application Support/infinitary/worktrees/018aeb98`],
  stops: [
    "container stop infinitary-systemd-proof; container rm infinitary-systemd-proof; container system stop",
  ],
};
const INF_3844: TaskTies = {
  taskId: "4d1c2b7a",
  key: "INF-3844",
  prefixes: [`${HOME}/Library/Application Support/infinitary/worktrees/4d1c2b7a`],
  stops: [],
};

describe("a machine program's open files", () => {
  it("keeps each listed program's paths from lsof", () => {
    const files = machineFilesFromLsof(TART_LSOF).get(22042);
    expect(files).toContain(`${HOME}/.tart/vms/runner-up-mini-vm1/disk.img`);
    expect(files).toContain(`${HOME}/.local/state/runner-up/agent/places/mini-vm1/share`);
    expect(files).not.toContain("->0x1c0cf2c1d6f6a7e3");
    expect(files).toHaveLength(7);
  });

  it("names a machine by its runtime's folder of machines", () => {
    expect(machineNames(PROOF_VM[0] ?? "")).toEqual(["infinitary-systemd-proof"]);
    expect(machineNames(`${HOME}/.tart/vms/runner-up-mini-vm1/disk.img`)).toEqual([
      "runner-up-mini-vm1",
    ]);
    expect(machineNames(`${HOME}/.lima/default/diffdisk`)).toEqual(["default"]);
    expect(machineNames(`${HOME}/.colima/_lima/colima/diffdisk`)).toEqual(["colima"]);
    expect(
      machineNames(
        `${HOME}/Library/Containers/com.utmapp.UTM/Data/Documents/Debian 12.utm/Data/disk.qcow2`,
      ),
    ).toEqual(["Debian 12"]);
    expect(
      machineNames(`${HOME}/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw`),
    ).toEqual([]);
  });

  it("knows Linux's names cut at 15 characters, and no shorter name", () => {
    expect(isMachineProgram("qemu-system-x86")).toBe(true);
    expect(isMachineProgram("cloud-hyperviso")).toBe(true);
    expect(isMachineProgram("firecracker")).toBe(true);
    expect(isMachineProgram("com.apple.Virtualization.Virtua")).toBe(true);
    expect(isMachineProgram("vf")).toBe(false);
    expect(isMachineProgram("qemu-img")).toBe(false);
  });
});

describe("the task a machine counts as", () => {
  it("counts INF-1361's proof container as its own, named by its registered stop", () => {
    expect(tieMachine(PROOF_VM, [INF_1361, INF_3844])).toEqual({
      status: "task",
      taskId: "018aeb98",
    });
  });

  it("leaves the container tool's builder, which no stop names, unclaimed", () => {
    expect(tieMachine(BUILDER_VM, [INF_1361, INF_3844])).toEqual({ status: "none" });
  });

  it("counts a machine whose name holds the task's key or code", () => {
    expect(tieMachine([`${CONTAINERS}/inf-3844-proof/rootfs.ext4`], [INF_1361, INF_3844])).toEqual({
      status: "task",
      taskId: "4d1c2b7a",
    });
    expect(tieMachine([`${HOME}/.lima/lab-4d1c2b7a/diffdisk`], [INF_1361, INF_3844])).toEqual({
      status: "task",
      taskId: "4d1c2b7a",
    });
    // INF-38440 is another task's key, not INF-3844's.
    expect(tieMachine([`${CONTAINERS}/inf-38440-proof/rootfs.ext4`], [INF_3844])).toEqual({
      status: "none",
    });
  });

  it("counts a machine whose disk or shared folder lies in the task's folder", () => {
    const shared = [`${HOME}/.tart/vms/runner/disk.img`, `${INF_3844.prefixes[0]}/fixtures/share`];
    expect(tieMachine(shared, [INF_1361, INF_3844])).toEqual({
      status: "task",
      taskId: "4d1c2b7a",
    });
  });

  it("never counts a stop that names a longer machine's name as naming this one", () => {
    const other: TaskTies = { ...INF_3844, stops: ["container stop infinitary-systemd-proof-2"] };
    expect(tieMachine(PROOF_VM, [other])).toEqual({ status: "none" });
  });

  it("keeps a machine two tasks tie shared, counted as no task's", () => {
    const both: TaskTies = { ...INF_3844, stops: ["container stop infinitary-systemd-proof"] };
    expect(tieMachine(PROOF_VM, [INF_1361, both])).toEqual({
      status: "shared",
      taskIds: ["018aeb98", "4d1c2b7a"],
    });
    expect(machineOwners(new Map([[70624, PROOF_VM]]), [INF_1361, both])).toEqual(new Map());
  });
});

/**
 * The one-owner rule, checked across every case of a bounded world: three
 * open tasks, each tying the machine by any subset of its folder, its stop
 * and its name. The machine counts as a task's exactly when one task ties it,
 * and as that task's; otherwise it counts as no task's.
 */
describe("bounded check: a machine counts as at most one task's", () => {
  it("holds for all 512 combinations of three tasks' ties", () => {
    const ids = ["0a1b2c3d", "4e5f6a7b", "8c9d0e1f"];
    const machine = "lab";
    const files = [`${CONTAINERS}/${machine}/rootfs.ext4`];
    let cases = 0;
    for (let mask = 0; mask < 512; mask++) {
      const tasks: TaskTies[] = ids.map((taskId, index) => {
        const bits = (mask >> (index * 3)) & 0b111;
        const work = `/work/${taskId}`;
        return {
          taskId,
          key: `INF-${index + 1}`,
          prefixes: [work],
          stops: bits & 0b010 ? [`container stop ${machine}`] : ["container system stop"],
        };
      });
      const tied = ids.filter((_, index) => ((mask >> (index * 3)) & 0b111) !== 0);
      const caseFiles = [
        ...files,
        ...ids.flatMap((taskId, index) =>
          (mask >> (index * 3)) & 0b001 ? [`/work/${taskId}/share`] : [],
        ),
      ];
      const caseName = ids
        .filter((_, index) => (mask >> (index * 3)) & 0b100)
        .map((_, at, all) => `inf-${ids.indexOf(all[at] ?? "") + 1}`)
        .join("-and-");
      const named = caseName
        ? [...caseFiles.slice(1), `${CONTAINERS}/${caseName}/rootfs.ext4`]
        : caseFiles;
      // A stop names `lab`, so a case that renames the machine keeps `lab` open too.
      const held = caseName ? [...named, ...files] : named;
      const expected =
        tied.length === 1
          ? { status: "task", taskId: tied[0] }
          : tied.length > 1
            ? { status: "shared", taskIds: tied }
            : { status: "none" };
      expect(tieMachine(held, tasks), `case ${mask}`).toEqual(expected);
      cases++;
    }
    expect(cases).toBe(512);
  });
});

/**
 * The memory reading: a machine program outside every task's tree, reading
 * none of its folders, counts toward the task whose registered stop names it,
 * written the way `infinitary-stops-axi add` writes it.
 */
describe("a memory reading counts a task's machine as that task's", () => {
  let dir: string | undefined;
  afterEach(() => {
    vi.restoreAllMocks();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  async function read(stops: string[]) {
    vi.spyOn(platform, "hostPlatform").mockReturnValue("linux");
    dir = mkdtempSync(join(tmpdir(), "inf-machine-ties-"));
    const root = join(dir, "018aeb98");
    const command = taskStopsCommand(root, () => 1_794_457_000_000);
    for (const stop of stops) command.add({ label: "Apple container service", command: stop });
    // SCR-910's machine programs: the proof machine (pid 70624, 6.6 GB) and the
    // builder (pid 17208, 2.2 GB), both started by launchd.
    const row = (pid: number, residentBytes: number) => ({
      pid,
      parent: 1,
      group: pid,
      started: "Wed Nov 11 20:25:09 2026",
      bornMs: 1_794_457_509_000,
      cpuMs: 1000,
      residentBytes,
    });
    const rows = [row(70624, 6.6 * 1024 ** 3), row(17208, 2.2 * 1024 ** 3)];
    const pass = (began: number): ProcessPass => ({
      rows,
      began,
      ended: began + 50,
      beganWall: 1_794_458_000_000 + began,
      folders: new Map(),
      names: new Map([
        [70624, "com.apple.Virt"],
        [17208, "com.apple.Virt"],
      ]),
    });
    let clock = 0;
    let reads = 0;
    const sampler = new ResourceSampler({
      memory: () => ({ totalBytes: 24 * 1024 ** 3, freeBytes: 1024 ** 3, availableBytes: 0 }),
      cpus: () => [
        {
          model: "Recorded CPU",
          speed: 0,
          times: { user: ++reads, nice: 0, sys: 1, idle: 1, irq: 0 },
        },
      ],
      processes: async () => pass(clock),
      machines: async () =>
        new Map([
          [70624, PROOF_VM],
          [17208, BUILDER_VM],
        ]),
      disk: {
        roots: [],
        tasks: () => [
          {
            taskId: "018aeb98",
            key: "INF-1361",
            root,
            temp: join(root, "temp"),
            evidence: join(root, "evidence"),
          },
        ],
        discovery: async (paths) => new Map(paths.map((path) => [path, null])),
      },
      now: () => clock,
      wait: async (ms) => {
        clock += ms;
      },
    });
    const observation = await sampler.read();
    sampler.dispose();
    if (observation.status !== "sampled" || observation.processes?.status !== "sampled")
      throw new Error("Process observation unavailable");
    return observation.processes;
  }

  it("counts the proof machine as INF-1361's and leaves the builder unclaimed", async () => {
    const processes = await read([
      "container stop infinitary-systemd-proof; container rm infinitary-systemd-proof; container system stop",
    ]);
    expect(processes.tasks).toEqual([
      expect.objectContaining({
        taskId: "018aeb98",
        processCount: 1,
        residentBytes: 6.6 * 1024 ** 3,
      }),
    ]);
    expect(processes.other).toMatchObject({ processCount: 1, residentBytes: 2.2 * 1024 ** 3 });
  });

  it("leaves both unclaimed when the task's stop names neither", async () => {
    const processes = await read(["container system stop"]);
    expect(processes.tasks).toEqual([]);
    expect(processes.other).toMatchObject({ processCount: 2 });
  });
});
