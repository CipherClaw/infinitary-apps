import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  CLAUDE,
  CODEX,
  DEVICE,
  handOver,
  MOVE,
  reading,
  recordOf,
  world,
} from "../../../tests/helpers/workTakeoverWorld";
import { AccountVault } from "../pi/accountVault";
import { git } from "../workspace/git";

/**
 * INF-13042 (INF-13035's approved plan, part 1): a first mate arriving on a
 * computer whose work service already ran its tasks takes that work over,
 * so the computer is one device with one set of sign-ins and one pool of
 * tasks. Real git and real folders laid out as a work service and a
 * just-placed record keep them; no sign-in is read or started.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const TIMEOUT_MS = 15_000;
describe("a first mate arriving over a computer's work service", () => {
  it(
    "takes its sign-ins, keeping one of each login and host both hold",
    async () => {
      const at = await world();
      const { result } = await handOver(at);
      expect(result.accounts).toEqual({ "svc-claude": "own-claude", "svc-codex": "svc-codex" });
      expect(result.forges).toEqual({ moved: ["gitlab.com"], kept: ["github.com"] });
      const vault = AccountVault.create({ accountsDir: join(at.homeData, "accounts") });
      expect(
        vault
          .list()
          .map((account) => `${account.providerId} ${account.id} ${account.login}`)
          .sort(),
      ).toEqual([`${CLAUDE} own-claude builder@example.com`, `${CODEX} svc-codex b@x`]);
      expect(vault.pinnedAccount(CODEX)).toBe("svc-codex");
      expect(existsSync(join(at.homeData, "accounts", CODEX, "svc-codex", "auth.json"))).toBe(true);
      expect(
        JSON.parse(readFileSync(join(at.homeData, "forges", "github.com", "sign-in.json"), "utf8")),
      ).toEqual({ from: "first mate" });
      expect(existsSync(join(at.homeData, "forges", "gitlab.com", "sign-in.json"))).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "re-links the task's working copy to the project folder, reading the same",
    async () => {
      const at = await world();
      const before = await reading(at.copy);
      const status = await git(at.copy, ["status", "--porcelain=v1", "--untracked-files=all"]);
      const { result } = await handOver(at);
      expect(result.tasks).toEqual([{ id: "t1", copy: "linked" }]);
      expect(await reading(at.copy)).toEqual(before);
      expect(
        realpathSync(
          await git(at.copy, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
        ),
      ).toBe(realpathSync(join(at.project, ".git")));
      expect(await git(at.copy, ["status", "--porcelain=v1", "--untracked-files=all"])).toBe(
        status,
      );
      expect(await git(at.project, ["rev-parse", "inf/fix-title"])).toBe(before.head);
      expect(await git(at.project, ["config", "branch.inf/fix-title.remote"])).toBe(
        "infinitary-inf/fix-title",
      );
      expect(await git(at.project, ["for-each-ref", "refs/infinitary-hand-over"])).toBe("");
      // The service's clone went aside with the rest of its folder.
      expect(existsSync(at.clone)).toBe(false);
      expect(existsSync(join(at.homeData, "moved-away", MOVE, "work", "repos", "project"))).toBe(
        true,
      );
    },
    TIMEOUT_MS,
  );

  it(
    "carries a copy a re-link cannot by packing and unpacking it, reading the same",
    async () => {
      const at = await world({ submodules: true });
      const before = await reading(at.copy);
      const { result, lines } = await handOver(at);
      expect(result.tasks).toEqual([{ id: "t1", copy: "unpacked" }]);
      expect(lines.join("\n")).toContain("it has submodules");
      expect(await reading(at.copy)).toEqual(before);
      expect(
        realpathSync(
          await git(at.copy, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
        ),
      ).toBe(realpathSync(join(at.project, ".git")));
    },
    TIMEOUT_MS,
  );

  it(
    "keeps a copy neither way carries on the service's clone, which stays",
    async () => {
      const at = await world({ submodules: true, detached: true });
      const before = await reading(at.copy);
      const { result } = await handOver(at);
      expect(result.tasks).toEqual([{ id: "t1", copy: "clone" }]);
      expect(result.clones).toEqual([at.clone]);
      expect(existsSync(at.clone)).toBe(true);
      expect(await reading(at.copy)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    "places the task on this computer, its folders and account its own",
    async () => {
      const at = await world();
      await handOver(at);
      const record = recordOf(at.homeData);
      const own = join(at.homeData, "crewmates", "t1");
      expect(record?.deviceId).toBeNull();
      expect(record?.worktreeDir).toBe(at.copy);
      expect(record?.sessionFile).toBe(join(own, "sessions", "conv-1.jsonl"));
      expect(record?.accountId).toBe("own-claude");
      expect(record?.shape?.computer_move).toMatchObject({
        from: DEVICE,
        phase: "retiring",
        restartFrom: "conv-1",
        joined: true,
      });
      expect(readFileSync(join(own, "evidence", "after.png"), "utf8")).toBe("png bytes");
      expect(readFileSync(join(own, "sessions", "conv-1.jsonl"), "utf8")).toBe(
        '{"type":"session"}\n',
      );
    },
    TIMEOUT_MS,
  );

  it(
    "sets the rest of the work folder aside, keeping what the first mate starts from",
    async () => {
      const at = await world();
      await handOver(at);
      const aside = join(at.homeData, "moved-away", MOVE, "work");
      for (const name of ["accounts", "forges", "route.json", "tasks", "repos"])
        expect([name, existsSync(join(aside, name))]).toEqual([name, true]);
      for (const name of ["app", "installed.json", "worktrees", "home.json"])
        expect([name, existsSync(join(at.workDir, name))]).toEqual([name, true]);
      // A login both held: the service's folder for it went aside, never dropped.
      expect(existsSync(join(aside, "accounts", CLAUDE, "svc-claude", "kept.json"))).toBe(true);
      expect(existsSync(join(aside, "forges", "github.com", "sign-in.json"))).toBe(true);
    },
    TIMEOUT_MS,
  );
});
