import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { insertDirectPrTask, recordPr, setup } from "../../../tests/helpers/prCiHarness";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git and three fetches.
vi.setConfig({ testTimeout: 10_000 });

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=Fixture", "-c", "user.email=test@example.com", "-C", cwd, ...args],
    { stdio: "pipe" },
  )
    .toString()
    .trim();

/**
 * INF-14524 (found reproducing outside issue #571): a merge's refresh of the
 * branch it goes onto stopped the merge with "Could not refresh main, ..."
 * when a crewmate's own fetch in its linked worktree, which shares
 * `refs/remotes/origin/*`, moved that ref while the refresh downloaded.
 */
it("merges when a crewmate's fetch moves origin/main to the tip during the merge's refresh", async () => {
  const h = setup({ realRange: true });
  await insertDirectPrTask(h.tasks, h.repos);
  const task = h.tasks.get("ab12cd34");
  if (!task?.repoId || !task.branch) throw new Error("the fixture task has no project");
  const home = task.repoDir;
  const address = "https://github.com/x/y.git";
  const bare = join(h.paths, "origin.git");
  const other = join(h.paths, "elsewhere");
  git(h.paths, "init", "-q", "--bare", "-b", "main", bare);
  git(h.paths, "clone", "-q", bare, other);
  git(other, "commit", "-q", "--allow-empty", "-m", "chore: start the meter project");
  const start = git(other, "rev-parse", "HEAD");
  git(other, "push", "-q", "origin", "main");
  git(home, "config", `url.${bare}.insteadOf`, address);
  git(home, "remote", "add", "origin", address);
  git(home, "fetch", "-q", "origin");
  h.repos.configure(task.repoId, { origin: address });
  git(home, "switch", "-q", "-c", task.branch, start);
  git(home, "commit", "-q", "--allow-empty", "-m", "fix: count each meter reading once");
  const head = git(home, "rev-parse", "HEAD");
  git(home, "push", "-q", "origin", `${task.branch}:refs/heads/${task.branch}`);
  // Origin's main moves on elsewhere, so the project's origin/main is behind it.
  git(other, "commit", "-q", "--allow-empty", "-m", "feat: show the weekly total");
  const tip = git(other, "rev-parse", "HEAD");
  git(other, "push", "-q", "origin", "main");

  // A crewmate's working copy: a linked worktree of the project's folder.
  const crew = join(h.paths, "crew-worktree");
  git(home, "worktree", "add", "-q", "-b", "crew-work", crew, start);
  // Origin's upload-pack for the project: once the refresh's fetch has sent its
  // first request, and so read origin/main's old value, the crewmate's own
  // fetch (the third serve, plain) runs to the end before the refresh's
  // download goes on. Protocol v0 keeps that request on one stream; the first
  // serve is the refresh's ls-remote lookup.
  const count = join(h.paths, "upload-pack-count");
  const raced = join(h.paths, "crewmate-fetched");
  const uploadPack = join(h.paths, "upload-pack.sh");
  writeFileSync(
    uploadPack,
    [
      "#!/bin/sh",
      `n=$(cat '${count}' 2>/dev/null || echo 0); n=$((n+1)); echo $n > '${count}'`,
      'if [ "$n" -ne 2 ]; then exec git-upload-pack "$@"; fi',
      "{ IFS= read -r first",
      `  git -C '${crew}' fetch -q origin main >&2 && touch '${raced}'`,
      "  printf '%s\\n' \"$first\"; cat; } | git-upload-pack \"$@\"",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  git(home, "config", "remote.origin.uploadpack", uploadPack);
  git(home, "config", "protocol.version", "0");

  h.forge.change = {
    number: 23,
    url: "https://github.com/x/y/pull/23",
    branch: task.branch,
    headSha: head,
    base: "main",
    title: "fix: count each meter reading once",
  };
  recordPr(h.tasks, 23);
  h.readHead.mockResolvedValue(head);

  const merge = await h.service.merges.merge(task.id);

  expect(existsSync(raced)).toBe(true);
  expect(merge).toMatchObject({ ok: true });
  expect(h.forge.calls).toContain(`putIn ${task.branch} ${head}`);
  expect(git(home, "rev-parse", "refs/remotes/origin/main")).toBe(tip);
});
