import { createHash } from "node:crypto";
import type { ChangePresentation, ChangePresentationRecord } from "@shared/changePresentation";
import { appTool } from "../axi/appToolWords";
import { type ForgeChange, presentationLines } from "../forge";

/** Binds a reconciliation to the public reading, including the request and code it describes. */
export function squashReading(change: ForgeChange, title = change.title): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        change.number,
        change.headSha,
        title,
        presentationLines(change.body ?? ""),
        ...(change.contributorDescriptionHash ? [change.contributorDescriptionHash] : []),
      ]),
    )
    .digest("hex");
}

/** A renewed reading never overwrites a person's text or transfers a decision to another story. */
export function publishedSquash(
  story: ChangePresentation,
  record: ChangePresentationRecord,
  region: string,
  change: ForgeChange,
  inComment: boolean,
  publicTitle = change.title,
): ForgeChange {
  const reading = squashReading(change, publicTitle);
  const approved = record.reconciledSquash;
  const expected = [story.projectText, region].filter(Boolean).join("\n\n");
  const expectedTitle =
    record.published?.observedTitle ??
    (inComment ? undefined : (record.published?.title ?? story.title));
  const squash =
    approved?.revision === story.revision && approved.reading === reading
      ? approved
      : (expectedTitle === undefined || publicTitle === expectedTitle) &&
          record.published?.contributorDescriptionHash === change.contributorDescriptionHash &&
          presentationLines(change.body ?? "") === presentationLines(expected)
        ? story.squash
        : undefined;
  if (!squash)
    throw new Error(
      `Read the current pull request text and saved story. Reconcile the squash subject and body under the project's instructions, then call ${appTool("open_change")} with presentation ${story.revision} and recovery.squash {reading: "${reading}", subject, body}. This records only the commit message; it does not edit the pull request or approve a merge.`,
    );
  const title = inComment ? story.title : change.title;
  return {
    ...change,
    ...(inComment ? { title } : {}),
    ...(squash.subject !== title ? { squashSubject: squash.subject } : {}),
    squashMessage: squash.body,
  };
}
