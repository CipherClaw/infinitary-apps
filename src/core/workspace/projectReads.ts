import { createReadStream } from "node:fs";
import { lstat, open, opendir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, matchesGlob, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";

/**
 * The first mate's two reads of a project's folder (docs/axi-commands.md,
 * "The first mate's commands"): one file, and a search of names and text.
 * Both only read, and only inside the folder: every path is taken to its
 * real location, links included, before anything is opened, and a search
 * never follows a link. Each answer is bounded, so a large file or folder
 * costs a capped answer and says how to narrow it.
 */

/** Lines and characters one read prints at most. */
export const READ_MAX_LINES = 2_000;
export const READ_MAX_CHARS = 60_000;
/** A longer line is cut, so one minified line cannot fill the answer. */
export const READ_LINE_MAX_CHARS = 2_000;
/** Entries a search looks at, results it lists and the size of a file whose text it reads. */
export const SEARCH_MAX_ENTRIES = 20_000;
export const SEARCH_MAX_RESULTS = 100;
export const SEARCH_FILE_MAX_BYTES = 1_000_000;
export const SEARCH_LINE_MAX_CHARS = 200;
/** Folders a search never enters: version control's own store and installed packages. */
export const SEARCH_SKIPPED_FOLDERS: readonly string[] = [".git", "node_modules"];

/** A read the folder's bounds or the file refuse; its words say what to do instead. */
export class ProjectReadRefusal extends Error {}

function inside(root: string, real: string): boolean {
  return real === root || real.startsWith(root.endsWith(sep) ? root : root + sep);
}

/** Forward slashes on every system, so a pattern and an answer read the same everywhere. */
function shown(root: string, real: string): string {
  return relative(root, real).split(sep).join("/") || ".";
}

/**
 * `path`, relative to the folder or absolute, at its real location, or a
 * refusal when that location is outside the folder or missing.
 */
async function realInside(root: string, path: string): Promise<string> {
  const target = isAbsolute(path) ? path : resolve(root, path);
  let real: string;
  try {
    real = await realpath(target);
  } catch {
    // i18n-exempt: a tool answer served to the first mate
    throw new ProjectReadRefusal(`Nothing is at ${path} in this project.`);
  }
  if (!inside(root, real))
    // i18n-exempt: a tool answer served to the first mate
    throw new ProjectReadRefusal(`${path} is outside this project's folder, so nothing was read.`);
  return real;
}

/** True when the bytes hold a NUL, as a text file never does. */
function binary(bytes: Uint8Array): boolean {
  return bytes.includes(0);
}

async function looksBinary(file: string): Promise<boolean> {
  const handle = await open(file, "r");
  try {
    const head = new Uint8Array(8_192);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return binary(head.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

export type ProjectFileRead = {
  /** The file as the folder names it, with forward slashes. */
  path: string;
  from: number;
  /** The last line printed; less than `from` when the range held none. */
  to: number;
  /** Every line in the file, when the read reached its end. */
  total?: number;
  lines: string[];
  /** The read stopped at its line or character cap before `to` or the end. */
  capped: boolean;
};

/**
 * Lines `from` to `to` (1-based, inclusive; the end of the file when `to`
 * is absent) of a text file inside `folder`, at most `READ_MAX_LINES` lines
 * and `READ_MAX_CHARS` characters.
 */
export async function readProjectFile(
  folder: string,
  path: string,
  range: { from?: number; to?: number } = {},
): Promise<ProjectFileRead> {
  const root = await realpath(folder);
  const real = await realInside(root, path);
  const info = await stat(real);
  if (info.isDirectory())
    // i18n-exempt: a tool answer served to the first mate
    throw new ProjectReadRefusal(`${path} is a folder; search it for the files it holds.`);
  if (!info.isFile())
    // i18n-exempt: a tool answer served to the first mate
    throw new ProjectReadRefusal(`${path} is not a file, so nothing was read.`);
  if (await looksBinary(real))
    // i18n-exempt: a tool answer served to the first mate
    throw new ProjectReadRefusal(`${path} is not text, so nothing was read.`);
  const from = Math.max(1, range.from ?? 1);
  const to = range.to;
  if (to !== undefined && to < from)
    // i18n-exempt: a tool answer served to the first mate
    throw new ProjectReadRefusal(`The range ends at line ${to}, before its first line ${from}.`);
  const lines: string[] = [];
  let chars = 0;
  let number = 0;
  let capped = false;
  let ended = true;
  const reader = createInterface({
    input: createReadStream(real, { encoding: "utf8" }),
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  try {
    for await (const line of reader) {
      number += 1;
      if (number < from) continue;
      if (to !== undefined && number > to) {
        ended = false;
        break;
      }
      const cut =
        line.length > READ_LINE_MAX_CHARS
          ? // i18n-exempt: a tool answer served to the first mate
            `${line.slice(0, READ_LINE_MAX_CHARS)} [cut: ${line.length} characters]`
          : line;
      if (lines.length >= READ_MAX_LINES || chars + cut.length > READ_MAX_CHARS) {
        capped = true;
        ended = false;
        break;
      }
      lines.push(cut);
      chars += cut.length + 1;
    }
  } finally {
    reader.close();
  }
  return {
    path: shown(root, real),
    from,
    to: from + lines.length - 1,
    ...(ended ? { total: number } : {}),
    lines,
    capped,
  };
}

export type ProjectSearch = {
  /** Files whose name matched, with forward slashes. */
  files: string[];
  /** Lines whose text matched, cut to `SEARCH_LINE_MAX_CHARS`. */
  matches: { path: string; line: number; text: string }[];
  /** The search stopped at `SEARCH_MAX_RESULTS` results or `SEARCH_MAX_ENTRIES` entries. */
  stopped?: "results" | "entries";
  /** Files too large to read for text, named so the reader knows they were not searched. */
  skippedLarge: string[];
};

/**
 * Files inside `folder` (or its folder `under`) whose name matches the glob
 * `names` - against the file's own name when the pattern has no `/`, else
 * against its path in the folder - and lines whose text matches the regular
 * expression `text`; with both, lines of the matching files only.
 */
export async function searchProject(
  folder: string,
  query: { names?: string; text?: string; under?: string },
): Promise<ProjectSearch> {
  if (!query.names && !query.text)
    // i18n-exempt: a tool answer served to the first mate
    throw new ProjectReadRefusal("Give a names pattern, a text expression or both.");
  let pattern: RegExp | undefined;
  if (query.text) {
    try {
      pattern = new RegExp(query.text);
    } catch (error) {
      // i18n-exempt: a tool answer served to the first mate
      throw new ProjectReadRefusal(
        `The text expression does not parse: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  const root = await realpath(folder);
  const start = query.under ? await realInside(root, query.under) : root;
  if (!(await stat(start)).isDirectory())
    // i18n-exempt: a tool answer served to the first mate
    throw new ProjectReadRefusal(`${query.under} is a file; read it instead.`);
  const found: ProjectSearch = { files: [], matches: [], skippedLarge: [] };
  const named = (path: string, name: string) =>
    !query.names || matchesGlob(query.names.includes("/") ? path : name, query.names);
  const results = () => found.files.length + found.matches.length;
  let entries = 0;
  const folders = [start];
  walk: while (folders.length > 0) {
    const dir = folders.shift() as string;
    const listing = await opendir(dir).catch(() => undefined);
    if (!listing) continue;
    for await (const entry of listing) {
      entries += 1;
      if (entries > SEARCH_MAX_ENTRIES) {
        found.stopped = "entries";
        break walk;
      }
      const full = resolve(dir, entry.name);
      // An entry's type is the link's own, never its target's, so a link is neither a folder nor
      // a file here and a search never leaves the folder through one.
      if (entry.isDirectory()) {
        if (!SEARCH_SKIPPED_FOLDERS.includes(entry.name)) folders.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const path = shown(root, full);
      if (!named(path, entry.name)) continue;
      if (!pattern) {
        found.files.push(path);
        if (results() >= SEARCH_MAX_RESULTS) {
          found.stopped = "results";
          break walk;
        }
        continue;
      }
      const info = await lstat(full).catch(() => undefined);
      if (!info?.isFile()) continue;
      if (info.size > SEARCH_FILE_MAX_BYTES) {
        found.skippedLarge.push(path);
        continue;
      }
      const bytes = await readFile(full).catch(() => undefined);
      if (!bytes || binary(bytes)) continue;
      const lines = bytes.toString("utf8").split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] as string;
        if (!pattern.test(line)) continue;
        found.matches.push({
          path,
          line: index + 1,
          text:
            line.length > SEARCH_LINE_MAX_CHARS ? `${line.slice(0, SEARCH_LINE_MAX_CHARS)}…` : line,
        });
        if (results() >= SEARCH_MAX_RESULTS) {
          found.stopped = "results";
          break walk;
        }
      }
    }
  }
  return found;
}
