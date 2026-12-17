import { under } from "./workingFolders";

/**
 * Which open task a machine counts as (docs/helper.md, "A task's machines"). A
 * machine is a program that runs a whole guest system, such as a Linux
 * container's or virtual machine's, which the system's own launcher starts, so
 * it sits outside every task's process tree. What ties it to a task is read
 * from the files it holds open, never from its arguments or environment.
 */

/**
 * A runtime's folder of machines: the folder named after `parent` is one
 * machine's, and its name is that machine's name. A runtime that keeps one
 * machine for every user of it, such as Docker Desktop's, has no entry, so its
 * machine is tied only by a task's folder.
 */
export type MachineFolder = { kind: string; parent: RegExp };

export const MACHINE_FOLDERS: readonly MachineFolder[] = [
  { kind: "apple-container", parent: /\/com\.apple\.container\/containers\/([^/]+)\// },
  { kind: "tart", parent: /\/\.tart\/vms\/([^/]+)\// },
  { kind: "lima", parent: /\/(?:\.lima|\.colima\/_lima)\/([^/]+)\// },
  { kind: "utm", parent: /\/([^/]+)\.utm\// },
  { kind: "ios-simulator", parent: /\/com\.apple\.CoreSimulator\.SimDevice\.([0-9A-Fa-f-]{36})\// },
  { kind: "android-avd", parent: /\/([^/]+)\.avd\// },
];

/** The machines whose own folders hold `file`, by runtime and name. */
export function machineNames(
  file: string,
  places: readonly MachineFolder[] = MACHINE_FOLDERS,
): string[] {
  return places.flatMap(({ parent }) => {
    const name = parent.exec(file)?.[1];
    return name && name !== "." && name !== ".." ? [name] : [];
  });
}

/** One open task here and what can tie a machine to it. */
export type TaskTies = {
  taskId: string;
  /** Its key, such as INF-1361, where this computer knows it. */
  key?: string;
  /** Its working copy and temporary folder, in their own spellings and real paths. */
  prefixes: readonly string[];
  /** Its registered stops' commands (docs/leftover-programs.md, "Registering a stop"). */
  stops: readonly string[];
};

export type MachineTie =
  | { status: "task"; taskId: string }
  /** Several tasks tie it: it counts as no task's, as a shared program does. */
  | { status: "shared"; taskIds: string[] }
  | { status: "none" };

/**
 * `word` stands in `text` with no letter or digit beside it, and for a machine
 * name no character a name can hold either, so `proof` is not found in `proof-2`.
 */
function holdsWord(text: string, word: string, nameCharacters: RegExp): boolean {
  if (!word) return false;
  const folded = text.toLowerCase();
  const wanted = word.toLowerCase();
  for (let at = folded.indexOf(wanted); at >= 0; at = folded.indexOf(wanted, at + 1)) {
    const before = folded[at - 1];
    const after = folded[at + wanted.length];
    if (
      (before === undefined || !nameCharacters.test(before)) &&
      (after === undefined || !nameCharacters.test(after))
    )
      return true;
  }
  return false;
}

const NAME_CHARACTER = /[a-z0-9._-]/;
const WORD_CHARACTER = /[a-z0-9]/;

/** Whether one task ties the machine holding `files` open, whose machine names are `names`. */
function ties(task: TaskTies, files: readonly string[], names: readonly string[]): boolean {
  // Its task folder: a disk, a shared folder or any file it holds lies in one.
  if (task.prefixes.length && files.some((file) => under(file, task.prefixes))) return true;
  // Its registered stop names the machine, which that stop shuts down at the close.
  if (names.some((name) => task.stops.some((stop) => holdsWord(stop, name, NAME_CHARACTER))))
    return true;
  // Its name holds the task's key or code.
  const marks = [task.key, task.taskId].filter((mark): mark is string => Boolean(mark));
  return names.some((name) => marks.some((mark) => holdsWord(name, mark, WORD_CHARACTER)));
}

/**
 * The task a machine counts as: the one open task that ties it, by its task
 * folder, its registered stop or its name. A machine more than one task ties
 * is shared and counts as no task's; one no task ties stays unclaimed.
 */
export function tieMachine(
  files: readonly string[],
  tasks: readonly TaskTies[],
  places: readonly MachineFolder[] = MACHINE_FOLDERS,
): MachineTie {
  const names = [...new Set(files.flatMap((file) => machineNames(file, places)))];
  const taskIds = [
    ...new Set(tasks.filter((task) => ties(task, files, names)).map((task) => task.taskId)),
  ];
  if (taskIds.length === 1 && taskIds[0]) return { status: "task", taskId: taskIds[0] };
  if (taskIds.length > 1) return { status: "shared", taskIds };
  return { status: "none" };
}

/** Each machine program's number and the task it counts as; shared and unclaimed ones are left out. */
export function machineOwners(
  machines: ReadonlyMap<number, readonly string[]>,
  tasks: readonly TaskTies[],
  places: readonly MachineFolder[] = MACHINE_FOLDERS,
): Map<number, string> {
  const owners = new Map<number, string>();
  if (tasks.length === 0) return owners;
  for (const [pid, files] of machines) {
    const tie = tieMachine(files, tasks, places);
    if (tie.status === "task") owners.set(pid, tie.taskId);
  }
  return owners;
}
