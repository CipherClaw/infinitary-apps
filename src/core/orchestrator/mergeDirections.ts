import { createHash } from "node:crypto";
import { cardWords } from "@shared/cardWords";
import { readyPresentation } from "@shared/changePresentation";
import { englishOf, said, saidPart } from "@shared/i18n/said";
import { isForkReview } from "@shared/mergeReview";
import { branchWorkGoesInto } from "@shared/workingBranch";
import { offeredRebuildBases } from "../batches/line";
import { declarationsOf } from "../batches/repairSet";
import type { EventScreenModels } from "../decisions/eventScreen";
import {
  MERGE_DECISION_DEADLINE_MS,
  MERGE_QUESTION_VERSION,
  type MergeDirection,
  readMergeQuestion,
} from "../decisions/mergeQuestion";
import { currentChange } from "../storage/changeProjection";
import type { DecisionStore, MergeReceipt } from "../storage/decisionStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { mergesInOwnBatch } from "./workShape";

export type MergeDecisionInputs = {
  models: EventScreenModels & { switchMark(): number };
  ledger: Pick<DecisionStore, "merge" | "recordMerge">;
  words(record: TaskRecord): string;
  directions(repo: string): MergeDirection[];
};
type Host = Pick<CrewSupervisorOptions, "tasks" | "repos" | "copiesOf" | "now">;
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function target(record: TaskRecord, review?: string) {
  const pull = review
    ? record.delivery?.mergeReviews?.find((item) => item.id === review)
    : record.delivery?.checkTarget;
  if (pull && isForkReview(pull)) return undefined;
  const own = currentChange(record.delivery, record.branch);
  const story = readyPresentation(record.delivery?.presentation);
  const repo = pull?.repoId ?? record.repoId;
  const head = review ? pull?.headSha : (record.delivery?.headSha ?? story?.head);
  return repo && head && (!review || pull)
    ? {
        head,
        repo,
        key: JSON.stringify([
          repo,
          pull?.host ?? null,
          pull?.owner ?? null,
          pull?.name ?? null,
          pull?.base ?? record.delivery?.prBase ?? null,
          pull?.headRepoId ?? pull?.headRepo ?? null,
          pull?.number ?? own.number ?? null,
          pull?.branch ?? own.branch,
        ]),
        pull,
      }
    : undefined;
}

export function mergeAnswerWords(receipt: MergeReceipt) {
  const d = receipt.direction;
  if (d && receipt.choice === `merge:d:${d.id}`)
    return saidPart("mergeDirectionSource", { id: `d:${d.id}`, words: d.words });
  if (d && receipt.choice === `ask:d:${d.id}`)
    return saidPart("mergeDirectionAsk", { id: `d:${d.id}` });
  return receipt.choice === "none"
    ? saidPart("mergeDirectionNone")
    : saidPart("mergeDirectionUnsure");
}

export class SupersededMergeOffer extends Error {}

/** Only the ledger, at this target and with its current facts, can attest to the decision. */
export class MergeDirections {
  private readonly pending = new Map<string, { head: string }>();
  constructor(
    private readonly host: Host,
    private readonly input: MergeDecisionInputs,
  ) {}
  enabled() {
    return this.input.models.allowsUse("merge");
  }

  private facts(record: TaskRecord, head: string, repo: string, own: boolean) {
    const policy = this.host.tasks.policiesOf(record);
    if (!policy || policy.autonomy.source !== "project" || !this.enabled()) return undefined;
    const project = this.host.repos.get(repo);
    const batch = project?.batch;
    const run = this.host.tasks.capture.automationRun(record.id);
    return {
      batchDelivery: own && mergesInOwnBatch(record, project),
      projectMerges: policy.autonomy.value,
      captainWords: this.input.words(record),
      automation: run
        ? { ruleId: run.ruleId, ...(run.run !== undefined ? { run: run.run } : {}) }
        : null,
      batchFix: !!batch && declarationsOf(batch, { taskId: record.id, head }).length > 0,
      care: policy.rigor.value,
      reviewAtHead:
        record.delivery?.reviewSha === head ? (record.delivery.reviewVerdict ?? null) : null,
      directions: this.input
        .directions(repo)
        .map(({ id, revision, text, origin, scope, heard }) => ({
          id,
          revision,
          text,
          origin,
          scope,
          heard,
        })),
    };
  }

  private context(record: TaskRecord, repo: string, facts: ReturnType<MergeDirections["facts"]>) {
    const project = this.host.repos.get(repo);
    return sha([facts, project?.origin, record.shape?.into ?? project?.workingBranch]);
  }

  current(record: TaskRecord, review?: string, at?: string): MergeReceipt | "checking" | undefined {
    const t = target(record, review);
    if (!t || (at && t.head !== at) || !this.enabled()) return undefined;
    // A second offer can describe different work at the same head. Its predecessor cannot dispatch while the new question is open.
    if (this.pending.get(`${record.id}:${t.key}`)?.head === t.head) return "checking";
    const receipt = this.input.ledger.merge(record.id, t.key);
    if (!receipt || receipt.head !== t.head) return undefined;
    let facts: ReturnType<MergeDirections["facts"]>;
    try {
      facts = this.facts(record, t.head, t.repo, !t.pull);
    } catch {
      return undefined;
    }
    if (!facts || receipt.contextSha !== this.context(record, t.repo, facts)) return undefined;
    if (!receipt.direction) return receipt;
    const d = facts.directions.find(
      (d) => d.id === receipt.direction?.id && d.revision === receipt.direction.revision,
    );
    if (!d || (receipt.choice.startsWith("merge:") && (!d.heard || d.origin !== "captain-turn")))
      return undefined;
    return receipt.choice === `merge:d:${d.id}` || receipt.choice === `ask:d:${d.id}`
      ? receipt
      : undefined;
  }

  async offer(
    record: TaskRecord,
    review: string | undefined,
    card: { title: string; body: string },
  ): Promise<MergeReceipt | undefined> {
    const t = target(record, review);
    if (!t) return undefined;
    const facts = this.facts(record, t.head, t.repo, !t.pull);
    if (!facts) return undefined;
    const contextSha = this.context(record, t.repo, facts);
    const mark = this.input.models.switchMark();
    const offeredCard = { title: card.title, text: cardWords(card.body) };
    const token = { head: t.head },
      key = `${record.id}:${t.key}`;
    const previous = this.input.ledger.merge(record.id, t.key);
    this.pending.set(key, token);
    const controller = new AbortController();
    const reusable = (stateSha: string) =>
      previous?.head === t.head &&
      (previous.outcome === "answered" || previous.outcome === "abstained") &&
      previous.version.replace(/-[a-f0-9]{12}$/, "") === MERGE_QUESTION_VERSION &&
      previous.contextSha === contextSha &&
      previous.stateSha === stateSha
        ? previous
        : undefined;
    let stateSha = sha([t.head, contextSha, offeredCard]);
    const fallback = {
      choice: "unsure" as const,
      outcome: "failed" as const,
      version: MERGE_QUESTION_VERSION,
      model: undefined,
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const read = async () => {
        // With no applicable directions the host knows the answer, without a model call.
        if (!facts.directions.length)
          return { ...fallback, choice: "none" as const, outcome: "answered" as const };
        // A different repository or review base must not borrow the task checkout's files.
        if (t.repo !== record.repoId || (t.pull && !t.pull.base && t.pull.branch !== record.branch))
          return fallback;
        const project = this.host.repos.get(t.repo);
        const branch =
          t.pull?.base ?? record.delivery?.prBase ?? branchWorkGoesInto(record, project);
        // A new rebuild instruction names a possible base for a later commit, not a change to this head’s permission.
        const batchBases =
          facts.batchDelivery && project?.batch
            ? offeredRebuildBases(project.batch, record.id)
            : undefined;
        const files = await this.host
          .copiesOf?.(record.deviceId ?? null)
          .fileStats(record.id, t.head, branch, batchBases);
        if (!files || controller.signal.aborted) return fallback;
        const input = { ...facts, card: offeredCard, files };
        // Compare the actual question inputs, never the random fence around the card.
        stateSha = sha(input);
        return (
          reusable(stateSha) ??
          readMergeQuestion(this.input.models, record.id, input, controller.signal)
        );
      };
      const result = await Promise.race([
        read().catch(() => fallback),
        new Promise<typeof fallback>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve(fallback);
          }, MERGE_DECISION_DEADLINE_MS);
        }),
      ]);
      const current = this.host.tasks.get(record.id);
      const now = current && target(current, review);
      if (this.pending.get(key) !== token || now?.head !== t.head || now.key !== t.key || !current)
        // i18n-exempt: a tool refusal served to the crewmate offering the merge
        throw new SupersededMergeOffer(
          "Another version or newer merge offer took the place of this card. Show the current offer instead.",
        );
      const latest = this.facts(current, t.head, t.repo, !t.pull);
      if (!latest) return undefined;
      if (
        this.input.models.switchMark() !== mark ||
        this.context(current, t.repo, latest) !== contextSha
      )
        // i18n-exempt: a tool refusal served to the crewmate offering the merge
        throw new SupersededMergeOffer(
          "The facts for this merge changed while its card was being checked. Show the current offer instead.",
        );
      const cached = reusable(stateSha);
      if (cached) return cached;
      const direction = facts.directions.find(
        (d) => result.choice === `merge:d:${d.id}` || result.choice === `ask:d:${d.id}`,
      );
      const receipt = this.input.ledger.recordMerge(
        record.id,
        t.key,
        this.host.now?.() ?? Date.now(),
        {
          head: t.head,
          version: result.version,
          stateSha,
          contextSha,
          choice: result.choice,
          outcome: result.outcome,
          ...(direction
            ? {
                direction: {
                  id: direction.id,
                  revision: direction.revision,
                  words: direction.text,
                },
              }
            : {}),
        },
        "model" in result ? result.model : undefined,
      );
      const line = said("mergeDirectionAtVersion", {
        head: t.head.slice(0, 12),
        answer: mergeAnswerWords(receipt),
      });
      this.host.tasks.note(record.id, englishOf(line), {
        news: true,
        data: { mergeDecision: receipt.row, head: t.head, said: line },
      });
      return receipt;
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (this.pending.get(key) === token) this.pending.delete(key);
    }
  }
}
