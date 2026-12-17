import type { FetchFailure } from "@shared/folderRefresh";
import { keptText } from "../keptRecord";

/** How long git's kept line may be: enough for a ref, a lock's path and git's reason. */
const SAID_CHARS = 240;

/**
 * How a `git fetch` failed, from the fields `runGitProcess` sets on its
 * failure: `killed` once the time limit stopped it, and git's exit `code`,
 * which is 1 when the fetch could not write or prune a ref and 128 when git
 * could not fetch at all (`FetchFailure`).
 */
export function fetchFailureKind(caught: unknown): FetchFailure["kind"] {
  const failure = caught as { killed?: unknown; code?: unknown } | undefined;
  if (failure?.killed === true) return "timeout";
  if (failure?.code === 1) return "ref-update";
  if (failure?.code === 128) return "transport";
  return "other";
}

/**
 * A failed fetch as it may be kept on a task's record and served in a brief
 * (INF-14571): its kind, and git's own line, which can name the address with
 * a sign-in or a token in it, so both are taken out first. A git that said
 * nothing, as one the time limit stopped often has, keeps the kind alone.
 */
export function fetchFailure(caught: unknown): FetchFailure {
  const kind = fetchFailureKind(caught);
  const failure = caught as { stderr?: unknown; message?: unknown } | undefined;
  const lines = (text: unknown) =>
    (typeof text === "string" ? text : "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  const stderr = lines(failure?.stderr);
  // A git that ran and said nothing fails with "Command failed: <its command>", which says no more than the kind.
  // i18n-exempt: Node's own words for a failed command, matched and never shown
  const own = lines(failure?.message).find((line) => !line.startsWith("Command failed:"));
  const line =
    stderr.find((each) => /^(fatal|error):/.test(each)) ??
    stderr[0] ??
    (kind === "other" ? own : undefined);
  const said = line ? keptText(withoutSignIn(line), SAID_CHARS) : "";
  return said ? { kind, said } : { kind };
}

/**
 * `text` with the sign-in of every address in it taken out: everything after
 * a URL's scheme up to the last `@` before a space, since a password git
 * echoes as given may hold a slash or a quote, and everything before the
 * last `@` ahead of the host in git's `user@host:path` form.
 */
function withoutSignIn(text: string): string {
  return text
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)\S*@/gi, "$1")
    .replace(/(?<![^\s'"(])[^\s'"(]\S*@(?=[a-z0-9.-]+:)/gi, "");
}
