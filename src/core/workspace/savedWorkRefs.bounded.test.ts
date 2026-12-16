import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type * as Git from "./git";
import { git } from "./git";
import { makeMissingRefs, nameSavedWorkAgain } from "./savedWorkRefs";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** What another program does to a folder between the repair's read of its refs and its write. */
const meanwhile = vi.hoisted(() => new Map<string, () => void>());
vi.mock("./git", async (importOriginal) => {
  const real = await importOriginal<typeof Git>();
  return {
    ...real,
    git: (repoDir: string, args: string[], options?: object) => {
      if (args[0] === "update-ref") {
        meanwhile.get(repoDir)?.();
        meanwhile.delete(repoDir);
      }
      return real.git(repoDir, args, options);
    },
  };
});

vi.setConfig({ testTimeout: 30_000 });

// INF-13489, for INF-13480's finding: a move of the first mate carried saved
// work's commits into each project and left the refs naming them behind, so no
// task could start from that work. The rule: after a launch, a ref the record
// names is at its recorded commit if it was missing and git holds that commit
// whole, and every other ref, the checkout and the index are as they were.

/** What git holds of the commit the record names. */
const COMMITS = [
  "whole",
  "gone",
  "without a file",
  "without a folder",
  "without its parent",
  "a file's id",
  "a tag's id",
] as const;
type Commit = (typeof COMMITS)[number];

/** What stands at the ref's name when the launch comes. */
const REFS = [
  "missing",
  "at the recorded commit",
  "at the recorded commit, packed",
  "at another commit",
  "at another commit, packed",
  "made meanwhile at another commit",
  "a link to a missing branch",
  "unreadable",
] as const;
type Ref = (typeof REFS)[number];
type Save = { commit: Commit; ref: Ref };

const SIDES = ["a", "b"] as const;
const refOf = (side: string) => `refs/infinitary/kept/${side}`;

let template: string;
let other: string;
const shas = new Map<string, string>();

beforeAll(async () => {
  template = scratchDir("infinitary-saved-refs-");
  const run = (...args: string[]) => git(template, args);
  await run("init", "--quiet", "--initial-branch=main");
  await run("config", "user.name", "Test");
  await run("config", "user.email", "test@localhost");
  writeFileSync(join(template, "readme"), "first\n");
  await run("add", "readme");
  await run("commit", "--quiet", "-m", "first");
  const base = await run("rev-parse", "HEAD");
  const save = async (name: string, parents: string[] = [base]) => {
    const file = await git(template, ["hash-object", "-w", "--stdin"], { input: `${name}\n` });
    const inner = await git(template, ["hash-object", "-w", "--stdin"], { input: `in ${name}\n` });
    const folder = await git(template, ["mktree"], { input: `100644 blob ${inner}\tinner\n` });
    const tree = await git(template, ["mktree"], {
      input: `100644 blob ${file}\tfile\n040000 tree ${folder}\tfolder\n`,
    });
    const commit = await run(
      "commit-tree",
      tree,
      "-m",
      name,
      ...parents.flatMap((sha) => ["-p", sha]),
    );
    return { commit, file, folder };
  };
  const lose = (sha: string) =>
    rmSync(join(template, ".git", "objects", sha.slice(0, 2), sha.slice(2)));
  other = (await save("another save")).commit;
  for (const side of SIDES) {
    const of = (commit: Commit, sha: string) => shas.set(`${side}:${commit}`, sha);
    of("whole", (await save(`${side} whole`)).commit);
    const gone = await save(`${side} gone`);
    of("gone", gone.commit);
    lose(gone.commit);
    const noFile = await save(`${side} without a file`);
    of("without a file", noFile.commit);
    lose(noFile.file);
    const noFolder = await save(`${side} without a folder`);
    of("without a folder", noFolder.commit);
    lose(noFolder.folder);
    const parent = await save(`${side} parent`);
    of("without its parent", (await save(`${side} child`, [base, parent.commit])).commit);
    lose(parent.commit);
    of("a file's id", (await save(`${side} file`)).file);
    const tagged = await save(`${side} tagged`);
    of(
      "a tag's id",
      await git(template, ["mktag"], {
        input: `object ${tagged.commit}\ntype commit\ntag ${side}\ntagger Test <test@localhost> 0 +0000\n\nsaved\n`,
      }),
    );
  }
});

const shaOf = (side: string, commit: Commit): string => {
  const sha = shas.get(`${side}:${commit}`);
  if (!sha) throw new Error(`no ${commit} save for ${side}`);
  return sha;
};

/** Every file of the repository that says where something points: refs, HEAD, the index, logs and locks. */
function pointers(repo: string): Record<string, string> {
  const gitDir = join(repo, ".git");
  const found: Record<string, string> = {};
  const read = (path: string) => {
    found[path] = readFileSync(join(gitDir, path)).toString("base64");
  };
  for (const entry of readdirSync(gitDir, { withFileTypes: true }))
    if (entry.isFile()) read(entry.name);
  for (const area of ["refs", "logs"])
    for (const entry of readdirSync(join(gitDir, area), { recursive: true, withFileTypes: true }))
      if (entry.isFile()) read(join(entry.parentPath, entry.name).slice(gitDir.length + 1));
  return found;
}

const line = (text: string) => Buffer.from(`${text}\n`).toString("base64");

/** Lays the saves' refs in a copy of the template, launches the repair's git part and reads every pointer after. */
async function launch(repo: string, saves: readonly Save[]) {
  const gitDir = join(repo, ".git");
  rmSync(join(gitDir, "refs", "infinitary"), { recursive: true, force: true });
  rmSync(join(gitDir, "packed-refs"), { force: true });
  const write = (ref: string, text: string) => {
    mkdirSync(dirname(join(gitDir, ref)), { recursive: true });
    writeFileSync(join(gitDir, ref), `${text}\n`);
  };
  const packed: string[] = [];
  const later: (() => void)[] = [];
  const named = new Map<string, string>();
  const expected: string[] = [];
  for (const [index, { commit, ref }] of saves.entries()) {
    const side = SIDES[index] ?? "a";
    const name = refOf(side);
    const sha = shaOf(side, commit);
    named.set(name, sha);
    if (ref === "missing" && commit === "whole") expected.push(name);
    else if (ref === "at the recorded commit") write(name, sha);
    else if (ref === "at the recorded commit, packed") packed.push(`${sha} ${name}`);
    else if (ref === "at another commit") write(name, other);
    else if (ref === "at another commit, packed") packed.push(`${other} ${name}`);
    else if (ref === "made meanwhile at another commit") later.push(() => write(name, other));
    else if (ref === "a link to a missing branch") write(name, "ref: refs/heads/not-there");
    else if (ref === "unreadable") write(name, "not a commit");
  }
  if (packed.length)
    writeFileSync(
      join(gitDir, "packed-refs"),
      `# pack-refs with: peeled fully-peeled sorted \n${packed.sort().join("\n")}\n`,
    );
  const before = pointers(repo);
  if (later.length)
    meanwhile.set(repo, () => {
      for (const write of later) write();
      Object.assign(before, pointers(repo));
    });
  const { made } = await makeMissingRefs(repo, named);
  // The other program writes whether or not the repair came to write.
  meanwhile.get(repo)?.();
  meanwhile.delete(repo);
  const wanted = { ...before };
  for (const name of expected) wanted[name] = line(named.get(name) ?? "");
  return { made, expected: expected.length, after: pointers(repo), wanted };
}

/** Runs every case, a few repositories at once, and answers the ones that broke the rule. */
async function broken(cases: readonly (readonly Save[])[]) {
  const left = [...cases];
  const wrong: unknown[] = [];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      const repo = join(scratchDir("infinitary-saved-refs-"), "project");
      cpSync(template, repo, { recursive: true });
      for (let saves = left.pop(); saves; saves = left.pop()) {
        const { made, expected, after, wanted } = await launch(repo, saves);
        if (made !== expected || JSON.stringify(sorted(after)) !== JSON.stringify(sorted(wanted)))
          wrong.push({ saves, made, expected, after, wanted });
      }
    }),
  );
  return wrong;
}

const sorted = (record: Record<string, string>) =>
  Object.entries(record).sort(([one], [two]) => (one < two ? -1 : 1));

describe("saved work named again", () => {
  it("makes a missing ref of a commit git holds whole and changes nothing else, in every state of one save", async () => {
    const cases = COMMITS.flatMap((commit) => REFS.map((ref) => [{ commit, ref }]));
    expect(cases).toHaveLength(56);
    expect(await broken(cases)).toEqual([]);
  });

  it("judges each save on its own, in every ordered pair of states", async () => {
    const states = (["whole", "gone", "without a file", "a file's id"] as const).flatMap((commit) =>
      (
        [
          "missing",
          "at the recorded commit",
          "at another commit",
          "made meanwhile at another commit",
        ] as const
      ).map((ref) => ({ commit, ref })),
    );
    const cases = states.flatMap((one) => states.map((two) => [one, two]));
    expect(cases).toHaveLength(256);
    expect(await broken(cases)).toEqual([]);
  });

  it("leaves a project git can still copy whole, with saves it cannot use beside good ones", async () => {
    const repo = join(scratchDir("infinitary-saved-refs-"), "project");
    cpSync(template, repo, { recursive: true });
    const named = new Map(
      COMMITS.flatMap((commit, index) =>
        SIDES.map((side): [string, string] => [refOf(`${side}${index}`), shaOf(side, commit)]),
      ),
    );
    expect(await makeMissingRefs(repo, named)).toEqual({ made: 2, left: 12 });
    const bundle = join(dirname(repo), "all.bundle");
    await git(repo, ["bundle", "create", bundle, "--all"]);
    expect((await git(repo, ["bundle", "list-heads", bundle])).split("\n").sort()).toEqual(
      [
        `${await git(repo, ["rev-parse", "HEAD"])} HEAD`,
        `${await git(repo, ["rev-parse", "HEAD"])} refs/heads/main`,
        `${shaOf("a", "whole")} ${refOf("a0")}`,
        `${shaOf("b", "whole")} ${refOf("b0")}`,
      ].sort(),
    );
  });

  it("hands git no name from the record but a saved-work ref's", async () => {
    const repo = join(scratchDir("infinitary-saved-refs-"), "project");
    cpSync(template, repo, { recursive: true });
    const sha = shaOf("a", "whole");
    const before = pointers(repo);
    const logged: string[] = [];
    await nameSavedWorkAgain({
      page: async () => ({
        saves: [
          { repoId: "p", ref: "refs/heads/made", sha },
          { repoId: "p", ref: "refs/infinitary/kept/../../heads/made", sha },
          { repoId: "p", ref: `refs/infinitary/kept/a ${sha}\ncreate refs/heads/made`, sha },
          { repoId: "p", ref: refOf("a"), sha: `${sha}\ncreate refs/heads/made ${sha}` },
          { repoId: "p", ref: refOf("a"), sha: "HEAD" },
          { repoId: "p", ref: refOf("b"), sha },
        ],
        next: null,
      }),
      folderOf: () => repo,
      signal: new AbortController().signal,
      log: (text) => logged.push(text),
    });
    expect(pointers(repo)).toEqual({ ...before, [refOf("b")]: line(sha) });
    expect(logged).toEqual([`[workspace] saved work named again in ${repo}: 1 made, 0 left`]);
    expect(existsSync(join(repo, ".git", "refs", "heads", "made"))).toBe(false);
  });
});
