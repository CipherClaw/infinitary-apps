import { readdirSync } from "node:fs";
import { join } from "node:path";

export const VITEST_FILE = /^(src|tests)\/.+\.test\.tsx?$/;

/** What the compiler reads as a module; any other imported file is data. */
export const CODE_FILE = /\.[cm]?[jt]sx?$/;

export function unitFiles(root: string): string[] {
  return ["src", "tests"]
    .flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
        .filter((file) => VITEST_FILE.test(file)),
    )
    .sort();
}
