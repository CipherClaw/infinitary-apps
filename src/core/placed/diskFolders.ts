import { lstat, opendir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DiskRoot } from "@shared/diskResources";
import { hostPlatform } from "../platform";

export type DiskTaskFolders = {
  taskId: string;
  root: string;
  temp: string;
  evidence: string;
  work?: string;
  /** Its key, such as INF-1361, where this computer knows it; a machine named with it is its (`machineTies`). */
  key?: string;
};
export type DiskFolder = {
  taskId: string;
  root: DiskRoot;
  path: string;
  device: bigint;
  inode: bigint;
};
export type FolderSize = DiskFolder & { sizeBytes: number; basis: "allocated" | "logical" };

/** Most-specific roots win, so a file in temp is identified relative to temp and not the task record. */
export async function diskFolders(tasks: readonly DiskTaskFolders[]): Promise<DiskFolder[]> {
  const entries = tasks.flatMap(({ taskId, root, temp, evidence, work }) => [
    { taskId, root: "task" as const, path: root },
    { taskId, root: "temp" as const, path: temp },
    { taskId, root: "evidence" as const, path: evidence },
    ...(work ? [{ taskId, root: "working-copy" as const, path: work }] : []),
  ]);
  const folders = await Promise.all(
    entries.map(async ({ taskId, root, path }) => {
      try {
        const real = await realpath(path);
        const meta = await stat(real, { bigint: true });
        if (meta.isDirectory())
          return { taskId, root, path: real, device: meta.dev, inode: meta.ino };
      } catch {
        // An unprovisioned or unreadable folder is not a measured owner.
      }
      return undefined;
    }),
  );
  return folders
    .filter((folder) => folder !== undefined)
    .sort((a, b) => b.path.length - a.path.length);
}

/** Stay on the measured device, never traverse symlinks, and discard a partial measurement. */
async function measure(folder: DiskFolder, until: number): Promise<FolderSize | undefined> {
  const stack = [folder.path];
  const hardLinks = new Set<bigint>();
  let logical = 0n;
  let allocated = 0n;
  let allocationKnown = hostPlatform() !== "win32";
  try {
    while (stack.length > 0 && performance.now() < until) {
      const dir = await opendir(stack.pop() as string);
      for await (const entry of dir) {
        if (performance.now() >= until) return undefined;
        if (!entry.isFile() && !entry.isDirectory()) continue;
        const path = join(dir.path, entry.name);
        const meta = await lstat(path, { bigint: true }).catch(() => undefined);
        if (!meta || meta.dev !== folder.device) continue;
        if (meta.isDirectory()) stack.push(path);
        else if (meta.isFile()) {
          if (meta.nlink > 1n) {
            if (hardLinks.has(meta.ino)) continue;
            hardLinks.add(meta.ino);
          }
          logical += meta.size;
          if (meta.blocks === undefined || meta.blocks < 0n) allocationKnown = false;
          else allocated += meta.blocks * 512n;
        }
      }
    }
    const sizeBytes = Number(allocationKnown ? allocated : logical);
    if (stack.length === 0 && Number.isSafeInteger(sizeBytes))
      return { ...folder, sizeBytes, basis: allocationKnown ? "allocated" : "logical" };
  } catch {
    // A folder that disappeared or could not be read is not an empty folder.
  }
  return undefined;
}

export async function readDiskFolderSizes(
  folders: readonly DiskFolder[],
  devices: ReadonlySet<bigint>,
): Promise<FolderSize[]> {
  const perTask = new Map<string, DiskFolder[]>();
  const seen = new Set<string>();
  for (const folder of folders) {
    if (folder.root === "task" || !devices.has(folder.device)) continue;
    const identity = `${folder.device}:${folder.inode}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const roots = perTask.get(folder.taskId) ?? [];
    roots.push(folder);
    perTask.set(folder.taskId, roots);
  }
  const sizes: FolderSize[] = [];
  const next = perTask.values();
  const until = performance.now() + 6_000;
  await Promise.all(
    Array.from({ length: Math.min(4, perTask.size) }, async () => {
      for (let task = next.next(); !task.done && performance.now() < until; task = next.next()) {
        const taskLimit = Math.min(until, performance.now() + 1_000);
        for (const folder of task.value) {
          const size = await measure(folder, taskLimit);
          if (size) sizes.push(size);
        }
      }
    }),
  );
  return sizes;
}
