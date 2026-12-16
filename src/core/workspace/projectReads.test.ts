import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createProjectReadTools } from "../pi/projectReadTools";
import {
  READ_MAX_LINES,
  readProjectFile,
  SEARCH_MATCH_MS,
  SEARCH_MAX_RESULTS,
  searchProject,
} from "./projectReads";

// Intent: INF-10069's approved plan, part `firstmate-reads`, in the captain's words "two read-only
// commands inside the project, read a file and search": read a file "by a path inside the asked
// project's folder, with a size cap and an optional line range", and search "file names by pattern
// and file text by expression"; "neither writes, runs anything or reaches outside the folder".

/** A project folder beside a secret outside it, with links that point in and out. */
function layout() {
  const top = scratchDir("infinitary-project-reads-");
  const project = join(top, "meterlab");
  const outside = join(top, "private");
  mkdirSync(join(project, "src"), { recursive: true });
  mkdirSync(join(project, "node_modules", "dep"), { recursive: true });
  mkdirSync(join(project, ".git"), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(
    join(project, "README.md"),
    "# meterlab\n\nA small library that reads a water meter's pulses and turns them into litres.\n",
  );
  writeFileSync(
    join(project, "src", "meter.ts"),
    "export const LITRES_PER_PULSE = 0.5;\n\nexport function litres(pulses: number): number {\n  return pulses * LITRES_PER_PULSE;\n}\n",
  );
  writeFileSync(join(project, "node_modules", "dep", "index.ts"), "export const litres = 1;\n");
  writeFileSync(join(project, ".git", "config"), "litres\n");
  writeFileSync(join(outside, "secret.txt"), "OUTSIDE-SECRET litres\n");
  symlinkSync(outside, join(project, "out-dir"));
  symlinkSync(join(outside, "secret.txt"), join(project, "out-file"));
  symlinkSync(join(project, "src"), join(project, "in-dir"));
  return { top, project, outside };
}

describe("reading a project's file", () => {
  it("prints the file's lines with their numbers and how many it has", async () => {
    const { project } = layout();
    const [read] = createProjectReadTools((name) =>
      name === "meterlab" ? { name: "meterlab", path: project } : undefined,
    );
    const answer = await read.run({ project: "meterlab", path: "src/meter.ts" });
    expect(answer.text).toBe(
      [
        "project: meterlab",
        "path: src/meter.ts",
        "lines: 1-5 of 5",
        "1\texport const LITRES_PER_PULSE = 0.5;",
        "2\t",
        "3\texport function litres(pulses: number): number {",
        "4\t  return pulses * LITRES_PER_PULSE;",
        "5\t}",
      ].join("\n"),
    );
  });

  it("prints only the lines a range asks for, and says where to read on", async () => {
    const { project } = layout();
    const got = await readProjectFile(project, "src/meter.ts", { from: 3, to: 4 });
    expect(got.lines).toEqual([
      "export function litres(pulses: number): number {",
      "  return pulses * LITRES_PER_PULSE;",
    ]);
    expect(got.total).toBeUndefined();
    const [read] = createProjectReadTools(() => ({ name: "meterlab", path: project }));
    const answer = await read.run({ project: "meterlab", path: "src/meter.ts", from: 3, to: 4 });
    expect(answer.text).toContain("lines: 3-4\n");
    expect(answer.text.endsWith("help: read on with --from 5")).toBe(true);
  });

  it("stops a long file at its cap and says where to read on", async () => {
    const { project } = layout();
    const count = READ_MAX_LINES + 500;
    writeFileSync(
      join(project, "big.log"),
      Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n"),
    );
    const got = await readProjectFile(project, "big.log");
    expect(got.capped).toBe(true);
    expect(got.lines).toHaveLength(READ_MAX_LINES);
    expect(got.lines.at(-1)).toBe(`line ${READ_MAX_LINES}`);
    const rest = await readProjectFile(project, "big.log", { from: READ_MAX_LINES + 1 });
    expect(rest.lines).toHaveLength(500);
    expect(rest.total).toBe(count);
  });

  // Fifty reads that stop before a file's end leave no file open.
  it("leaves no file open after reads that stop before the end", async () => {
    const { project } = layout();
    const before = readdirSync("/dev/fd").length;
    for (let page = 0; page < 50; page += 1)
      await readProjectFile(project, "src/meter.ts", { from: 1, to: 1 });
    expect(readdirSync("/dev/fd").length - before).toBeLessThan(5);
  });

  it("refuses a folder, a file that is not text and a range that ends before it starts", async () => {
    const { project } = layout();
    writeFileSync(join(project, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
    await expect(readProjectFile(project, "src")).rejects.toThrow("is a folder");
    await expect(readProjectFile(project, "logo.png")).rejects.toThrow("is not text");
    await expect(readProjectFile(project, "README.md", { from: 4, to: 2 })).rejects.toThrow(
      "before its first line",
    );
  });

  it("refuses a project the app does not have", async () => {
    const [read] = createProjectReadTools(() => undefined);
    await expect(read.run({ project: "nowhere", path: "README.md" })).rejects.toThrow(
      'No project "nowhere"',
    );
  });
});

describe("searching a project", () => {
  it("finds file names by a pattern, by their own name or their path", async () => {
    const { project } = layout();
    expect((await searchProject(project, { names: "*.ts" })).files).toEqual(["src/meter.ts"]);
    expect((await searchProject(project, { names: "src/**" })).files).toEqual(["src/meter.ts"]);
    expect((await searchProject(project, { names: "*.md" })).files).toEqual(["README.md"]);
  });

  it("finds lines by an expression, skipping version control's store and installed packages", async () => {
    const { project } = layout();
    const found = await searchProject(project, { text: "litres\\(" });
    expect(found.matches).toEqual([
      {
        path: "src/meter.ts",
        line: 3,
        text: "export function litres(pulses: number): number {",
      },
    ]);
    const both = await searchProject(project, { names: "*.md", text: "litres" });
    expect(both.matches.map((match) => match.path)).toEqual(["README.md"]);
  });

  it("stops at its result cap and says so", async () => {
    const { project } = layout();
    mkdirSync(join(project, "many"));
    for (let index = 0; index < SEARCH_MAX_RESULTS + 20; index += 1)
      writeFileSync(join(project, "many", `${index}.txt`), "x\n");
    const found = await searchProject(project, { names: "*.txt" });
    expect(found.files).toHaveLength(SEARCH_MAX_RESULTS);
    expect(found.stopped).toBe("results");
  });

  // The expression's time grows with the line's length exponentially, so its thread is still
  // matching when the clock reaches the limit: the search answers only at the limit, and its
  // answering at all shows this thread was never held.
  it("answers a slow expression's search when its time is up, not before", async () => {
    const { project } = layout();
    mkdirSync(join(project, "slow"));
    writeFileSync(join(project, "slow", "bundle.js"), `${"a".repeat(64)}!\n`);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      let answer: Awaited<ReturnType<typeof searchProject>> | undefined;
      void searchProject(project, { text: "^(a|aa)+$", under: "slow" }).then((found) => {
        answer = found;
      });
      const turns = async () => {
        for (let turn = 0; answer === undefined && turn < 10_000; turn += 1)
          await new Promise((next) => setImmediate(next));
      };
      while (vi.getTimerCount() === 0) await new Promise((next) => setImmediate(next));
      vi.advanceTimersByTime(SEARCH_MATCH_MS - 1);
      await turns();
      expect(answer).toBeUndefined();
      vi.advanceTimersByTime(1);
      await turns();
      expect(answer?.stopped).toBe("time");
      expect(answer?.matches).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses an expression that does not parse, and a search with nothing to find", async () => {
    const { project } = layout();
    await expect(searchProject(project, { text: "(" })).rejects.toThrow("does not parse");
    await expect(searchProject(project, {})).rejects.toThrow("Give a names pattern");
  });
});

// The rule, as the captain's words give it: whatever path a read or search is handed, it prints
// nothing from outside the project's folder. A bounded check: every path of up to four parts drawn
// from the parts below, read and searched under, on a real folder whose links point out and in.
// The outside file holds a marker no file inside holds, so an answer that holds it left the folder.
describe("the project's folder bounds every read and search", () => {
  const PARTS = [
    "..",
    ".",
    "src",
    "meter.ts",
    "out-dir",
    "out-file",
    "in-dir",
    "private",
    "secret.txt",
    "meterlab",
  ];
  const MARKER = "OUTSIDE-SECRET";

  function paths(top: string): string[] {
    const all: string[] = [];
    const grow = (prefix: string[]) => {
      if (prefix.length > 0) all.push(prefix.join("/"));
      if (prefix.length === 4) return;
      for (const part of PARTS) grow([...prefix, part]);
    };
    grow([]);
    // Each also as an absolute path from the folder above the project.
    return [...all, ...all.map((path) => join(top, path))];
  }

  it("prints no byte of a file outside it, for every path up to four parts", async () => {
    const { top, project } = layout();
    const [read, search] = createProjectReadTools(() => ({ name: "meterlab", path: project }));
    const cases = paths(top);
    expect(cases.length).toBe(2 * (10 + 100 + 1_000 + 10_000));
    let readsAnswered = 0;
    let searchesAnswered = 0;
    for (const path of cases) {
      const answer = await read.run({ project: "meterlab", path }).then(
        (output) => output.text,
        (error: Error) => error.message,
      );
      expect(answer, path).not.toContain(MARKER);
      if (answer.includes("\tA small library") || answer.includes("LITRES_PER_PULSE"))
        readsAnswered += 1;
      const found = await search
        .run({ project: "meterlab", text: "litres|LITRES", under: path })
        .then(
          (output) => output.text,
          (error: Error) => error.message,
        );
      expect(found, path).not.toContain(MARKER);
      if (found.includes("src/meter.ts")) searchesAnswered += 1;
    }
    // The check reached paths that do read inside, through `..`, `in-dir` and absolute paths alike.
    expect(readsAnswered).toBeGreaterThan(50);
    expect(searchesAnswered).toBeGreaterThan(100);
  }, 300_000);
});
