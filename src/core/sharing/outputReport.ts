import { CUSTOM_API_PROVIDER_PREFIX } from "@shared/customApi";
import {
  type DiagnosticEvent,
  type OutputReportWriter,
  reportProviderWord,
} from "@shared/diagnostics";
import * as m from "@shared/i18n/messages.generated";
import type {
  OutputReportAnswer,
  OutputReportModel,
  OutputReportPreview,
  OutputReportRequest,
  OutputReportTarget,
} from "@shared/outputReport";
import { catalogEntry } from "@shared/providers";
import type { SharingService } from "./sharingService";

/**
 * A phone's report of a model's words (docs/sharing.md, "A report of a
 * model's words"): the typed facts the computer adds to the phone's reason
 * and kind - who wrote the words and the kind of model connection - and the
 * one send. Nothing here reads the words themselves.
 */

/** The computer's records a report reads, each by id; none returns words. */
export type OutputReportReads = {
  /** A live or closed card's author and task, or null for a card this computer never kept. */
  card: (cardId: string) => { author: "firstmate" | "crewmate" | "host"; taskId?: string } | null;
  /** The provider id of the newest session a task ran, or null when it ran none. */
  taskProvider: (taskId: string) => string | null;
  /** The provider id the first mate runs on now, or null before it has a model. */
  firstmateProvider: () => string | null;
};

/** The provider of a task's newest session by its last turn, or null when it ran none or named none. */
export function newestProvider(
  sessions: readonly { provider: string | null; last_at: number }[],
): string | null {
  const newest = [...sessions].sort((a, b) => b.last_at - a.last_at)[0];
  return newest?.provider ?? null;
}

/** The provider word a report carries, from a provider id on record. */
export function reportProvider(providerId: string | null): string {
  if (providerId === null) return "unknown";
  const entry = catalogEntry(providerId);
  if (entry) return reportProviderWord(entry.id);
  // A custom connection's own name can be anything a person typed, so only that it was custom goes.
  return providerId.startsWith(CUSTOM_API_PROVIDER_PREFIX) ? "custom" : "unknown";
}

function sheetModel(providerId: string | null): OutputReportModel {
  const word = reportProvider(providerId);
  if (word === "custom" || word === "unknown") return { kind: word };
  const entry = providerId === null ? undefined : catalogEntry(providerId);
  return entry ? { kind: "named", name: entry.name } : { kind: "unknown" };
}

/** Who wrote the target and on which provider; a card the app wrote, or one never kept, is refused. */
function writerOf(
  target: OutputReportTarget,
  reads: OutputReportReads,
): { writer: OutputReportWriter; providerId: string | null } {
  if (target.place === "reply")
    return { writer: "firstmate", providerId: reads.firstmateProvider() };
  const card = reads.card(target.cardId);
  if (!card) throw new Error(m.settingsSharingReportNoCard());
  if (card.author === "host") throw new Error(m.settingsSharingReportAppCard());
  if (card.author === "firstmate")
    return { writer: "firstmate", providerId: reads.firstmateProvider() };
  return {
    writer: "crewmate",
    providerId: card.taskId ? reads.taskProvider(card.taskId) : null,
  };
}

export class OutputReports {
  constructor(
    private readonly sharing: Pick<SharingService, "reportSends" | "sendReport">,
    private readonly reads: OutputReportReads,
  ) {}

  /** What the phone's sheet lists before Send. */
  preview(target: OutputReportTarget): OutputReportPreview {
    const { writer, providerId } = writerOf(target, this.reads);
    return {
      place: target.place,
      writer,
      model: sheetModel(providerId),
      sends: this.sharing.reportSends(),
    };
  }

  /** The person pressed Send: the facts the preview listed, with the reason and the phone's kind, go once. */
  async send(request: OutputReportRequest): Promise<OutputReportAnswer> {
    const { writer, providerId } = writerOf(request.target, this.reads);
    const event: Extract<DiagnosticEvent, { name: "output_reported" }> = {
      name: "output_reported",
      data: {
        device: request.device,
        reason: request.reason,
        place: request.target.place,
        writer,
        provider: reportProvider(providerId),
      },
    };
    return { outcome: await this.sharing.sendReport(event) };
  }
}
