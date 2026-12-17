/**
 * Real git for the workspace service's tests: a service on a scratch data
 * folder, alone or with its default project already made.
 */

import { cpSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { appPathsFor } from "../../src/core/paths";
import { git } from "../../src/core/workspace/git";
import { WorkspaceService } from "../../src/core/workspace/workspaceService";
import { scratchDir } from "./scratchDirs";

export function emptyService() {
  const userData = scratchDir("infinitary-ws-");
  const paths = appPathsFor(userData);
  return { paths, workspace: new WorkspaceService(paths) };
}

// Only preparation is shared: no test ever opens this repository for writes.
// Making it is still exercised by `workspaceService.test.ts`, which makes one lazily.
let defaultRepoTemplate: Promise<string> | undefined;

/** A service whose default project is a copy of one made once per test file. */
export async function service() {
  defaultRepoTemplate ??= (async () => {
    const { workspace } = emptyService();
    const repo = await workspace.ensureDefaultRepo();
    await git(repo, ["config", "maintenance.auto", "false"]);
    return repo;
  })();
  const fixture = emptyService();
  mkdirSync(dirname(fixture.paths.defaultWorkspaceDir), { recursive: true });
  cpSync(await defaultRepoTemplate, fixture.paths.defaultWorkspaceDir, { recursive: true });
  return fixture;
}
