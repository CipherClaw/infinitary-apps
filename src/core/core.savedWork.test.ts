import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { retireClosedCopy } from "./computers/copyClose";
import { type Core, startCore } from "./index";
import { appPathsFor } from "./paths";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { openDatabase } from "./storage/db";
import { seedTask } from "./tasks/seedTask";
import { TaskService } from "./tasks/taskService";
import { git } from "./workspace/git";
import { seedProject } from "./workspace/seedProject";
import { awayCopyRefFor, keptRefFor, OLDER_KEPT_REF_PREFIX } from "./workspace/workspaceService";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

vi.setConfig({ testTimeout: 120_000 });

let core: Core | undefined;
let userDataDir: string;
let quotaDir: string;

afterEach(async () => {
  await core?.dispose();
  await catalogRefreshesSettled();
  rmSync(userDataDir, { recursive: true, force: true });
  rmSync(quotaDir, { recursive: true, force: true });
  delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
});

const refs = async (repo: string): Promise<Record<string, string>> =>
  Object.fromEntries(
    (await git(repo, ["for-each-ref", "--format=%(refname) %(objectname)"]))
      .split("\n")
      .map((each) => each.split(" ") as [string, string]),
  );

/** A project of the home that moved, with one commit saved on each ref, the last one listed being its newest. */
async function projectWith(dir: string, saves: readonly string[]): Promise<Map<string, string[]>> {
  mkdirSync(dir, { recursive: true });
  await git(dir, ["init", "--quiet", "--initial-branch=main"]);
  await git(dir, ["config", "user.name", "Test"]);
  await git(dir, ["config", "user.email", "test@localhost"]);
  writeFileSync(join(dir, "readme"), "first\n");
  await git(dir, ["add", "readme"]);
  await git(dir, ["commit", "--quiet", "-m", "first"]);
  const commits = new Map<string, string[]>();
  for (const [index, ref] of saves.entries()) {
    const file = await git(dir, ["hash-object", "-w", "--stdin"], { input: `work ${index}\n` });
    const tree = await git(dir, ["mktree"], { input: `100644 blob ${file}\tfile\n` });
    const earlier = commits.get(ref) ?? [];
    const parents = ["HEAD", ...earlier.slice(-1)].flatMap((sha) => ["-p", sha]);
    const sha = await git(dir, ["commit-tree", tree, "-m", `save ${index}`, ...parents]);
    await git(dir, ["update-ref", ref, sha]);
    commits.set(ref, [...earlier, sha]);
  }
  return commits;
}

/** The project as a move of the first mate that carried only branches and tags left it on the new computer. */
async function movedTo(to: string, from: string): Promise<void> {
  const bundle = join(scratchDir("infinitary-saved-work-move-"), "project.bundle");
  await git(from, ["bundle", "create", bundle, "--all"]);
  await git(from, ["clone", "--quiet", bundle, to]);
  await git(to, [
    "fetch",
    "--quiet",
    "--update-head-ok",
    bundle,
    "+refs/heads/*:refs/heads/*",
    "+refs/tags/*:refs/tags/*",
  ]);
  await git(to, ["remote", "remove", "origin"]);
}

// INF-13489, for INF-13480's finding: after a move of the first mate that
// carried only branches and tags, a task could not start from a closed task's
// work, though its commit was there. A launch makes those refs again.
it("makes the saved-work refs a move left behind again at launch, and never moves one that is there", async () => {
  const before = scratchDir("infinitary-saved-work-before-");
  const here = scratchDir("infinitary-saved-work-here-");
  userDataDir = scratchDir("infinitary-saved-work-");
  quotaDir = quotaFixture("infinitary-saved-work-quota-");
  process.env.PI_OFFLINE = "1";
  const older = `${OLDER_KEPT_REF_PREFIX}older`;
  const away = awayCopyRefFor("twice", 7);
  const shopSaves = await projectWith(join(before, "shop"), [
    keptRefFor("twice"),
    older,
    keptRefFor("twice"),
    away,
  ]);
  const aloneSaves = await projectWith(join(before, "own"), [keptRefFor("alone")]);
  const shop = join(here, "shop");
  const own = appPathsFor(userDataDir).defaultWorkspaceDir;
  await movedTo(shop, join(before, "shop"));
  await movedTo(own, join(before, "own"));
  const moved = await refs(shop);
  expect(Object.keys(moved)).toEqual(["refs/heads/main"]);
  const newest = (saves: Map<string, string[]>, ref: string): string => {
    const sha = saves.get(ref)?.at(-1);
    if (!sha) throw new Error(`nothing saved on ${ref}`);
    return sha;
  };

  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db });
  seedProject(db, { id: "shop", name: "shop", path: shop });
  seedProject(db, { id: "gone", name: "gone", path: join(here, "gone") });
  const close = async (id: string, ref: string, shas: readonly string[], repoId?: string) => {
    seedTask(tasks, { id, title: `Work ${id}`, status: "idle", ...(repoId ? { repoId } : {}) });
    for (const sha of shas)
      await retireClosedCopy(tasks, id, async () => ({
        outcome: "removed",
        kept: { ref, sha, dirty: false, unlandedCommits: 1 },
      }));
  };
  await close("twice", keptRefFor("twice"), shopSaves.get(keptRefFor("twice")) ?? [], "shop");
  await close("older", older, shopSaves.get(older) ?? [], "shop");
  await close("folderless", keptRefFor("folderless"), [newest(shopSaves, older)], "gone");
  await close("alone", keptRefFor("alone"), aloneSaves.get(keptRefFor("alone")) ?? []);
  tasks.placement.setAwayCopies("twice", [
    {
      from: "laptop",
      head: moved["refs/heads/main"] ?? "",
      at: 7,
      kept: { at: 8, ref: away, sha: newest(shopSaves, away) },
    },
  ]);
  // The first launch after the update: the read's index is not built yet.
  db.exec("DROP INDEX task_events_saved_work");
  db.close();

  const wanted = {
    ...moved,
    [keptRefFor("twice")]: newest(shopSaves, keptRefFor("twice")),
    [older]: newest(shopSaves, older),
    [away]: newest(shopSaves, away),
  };
  core = await startCore(fakeHost(userDataDir).host);
  await vi.waitFor(async () => expect(await refs(shop)).toEqual(wanted), {
    timeout: 20_000,
    interval: 50,
  });
  await vi.waitFor(
    async () =>
      expect((await refs(own))[keptRefFor("alone")]).toBe(newest(aloneSaves, keptRefFor("alone"))),
    { timeout: 20_000, interval: 50 },
  );
  await core.dispose();

  // Another program moved one ref and another is gone again: the next launch
  // makes the one that is gone and leaves the one that moved.
  const elsewhere = moved["refs/heads/main"] ?? "";
  await git(shop, ["update-ref", keptRefFor("twice"), elsewhere]);
  await git(shop, ["update-ref", "-d", older]);
  core = await startCore(fakeHost(userDataDir).host);
  await vi.waitFor(
    async () => expect(await refs(shop)).toEqual({ ...wanted, [keptRefFor("twice")]: elsewhere }),
    { timeout: 20_000, interval: 50 },
  );
});
