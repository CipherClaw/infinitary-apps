import { PolicyLocked } from "@shared/managedPolicy";
import type { OutputReportOutcome, OutputReportRequest } from "@shared/outputReport";
import { DEFAULT_SHARING } from "@shared/sharing";
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import type { TelemetryClient } from "../telemetry";
import { type OutputReportReads, OutputReports } from "./outputReport";
import { SharingService } from "./sharingService";

/**
 * The captain's choice on INF-14415 ("Privately to Infinitary Labs, typed
 * facts only, no words"; docs/sharing.md, "A report of a model's words"), as
 * one sentence: whatever the Diagnostics switch, the notice, other events,
 * a phone's events and the order they come in, pressing Send puts exactly one
 * body on the wire, carrying only the reason, the place, who wrote it, the
 * kind of model, the phone's kind and the app's version, under an ID that is
 * no install ID and no earlier body's, when no organization's policy turns
 * Diagnostics off and the build has an address; otherwise it puts nothing on
 * the wire; and a report is never kept to go later.
 *
 * A bounded check: every sequence of up to four of the operations below, on
 * a build with an address and on one without, each on a fresh real
 * SharingService over a real settings store, sent through the real
 * OutputReports. The expected outcome and body are worked out here from the
 * sentence and typed, never read from the code.
 */

const PHONE = "device-iphone";
const SITE = "site-1";
const VERSION = "1.2.3";

class Wire implements TelemetryClient {
  readonly bodies: Record<string, unknown>[] = [];
  /** What the endpoint answers; false stands for offline or a refusal. */
  accept = false;
  async send(body: Record<string, unknown>): Promise<boolean> {
    this.bodies.push(body);
    return this.accept;
  }
  async close(): Promise<void> {}
}

/** Lets a run of sends, each a resolved promise and then the next, land. */
async function settle(): Promise<void> {
  for (let index = 0; index < 40; index += 1) await Promise.resolve();
}

/** A crewmate's card whose task ran on Codex, as the card and task records read. */
const READS: OutputReportReads = {
  card: (cardId) =>
    cardId === "card-launch-week" ? { author: "crewmate", taskId: "INF-4821" } : null,
  taskProvider: (taskId) => (taskId === "INF-4821" ? "openai-codex" : null),
  firstmateProvider: () => "anthropic-claude",
};
const REPORT: OutputReportRequest = {
  target: { place: "card", cardId: "card-launch-week" },
  reason: "offensive",
  device: "android_phone",
};
/** What that report carries: its reason and phone, the card's writer and model, and the version. */
const REPORT_DATA = {
  device: "android_phone",
  reason: "offensive",
  place: "card",
  writer: "crewmate",
  provider: "openai_codex",
  version: VERSION,
};

const OPERATIONS = [
  "report",
  "record",
  "phone",
  "viewed",
  "on",
  "off",
  "lock",
  "unlock",
  "accept",
  "settle",
] as const;
type Operation = (typeof OPERATIONS)[number];

function* sequencesUpTo(length: number): Generator<Operation[]> {
  yield [];
  if (length === 0) return;
  for (const op of OPERATIONS) for (const rest of sequencesUpTo(length - 1)) yield [op, ...rest];
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function payloadOf(body: Record<string, unknown>): Record<string, unknown> {
  return body.payload as Record<string, unknown>;
}

describe("a report goes once, as typed facts only, whatever Diagnostics says, unless the policy stops it", () => {
  it("for every sequence of up to four operations, with an address and without", async () => {
    const settings = new SettingsStore(openInMemoryDatabase());
    const wrong: string[] = [];
    let cases = 0;
    for (const destination of ["a.example.com", null] as const) {
      for (const sequence of sequencesUpTo(4)) {
        cases += 1;
        settings.setSharing(DEFAULT_SHARING);
        const wire = new Wire();
        let locked = false;
        let minted = 0;
        const sharing = new SharingService({
          settings,
          emit: () => undefined,
          raw: wire,
          telemetryConfig: { websiteID: SITE, app: "firstmate-3000", version: VERSION },
          destination,
          decisions: { list: () => [], count: () => 0 },
          newInstallId: () => `00000000-0000-4000-8000-${String(++minted).padStart(12, "0")}`,
          diagnosticsLocked: () => locked,
        });
        const reports = new OutputReports(sharing, READS);
        sharing.start();
        const fail = (at: number, what: string) => {
          if (wrong.length < 5) wrong.push(`${destination} ${sequence.join(",")} @${at}: ${what}`);
        };
        // Every ID the wire has carried, and every install or phone ID kept, before each step.
        const seenIds = new Set<string>();
        for (const [at, op] of sequence.entries()) {
          const before = wire.bodies.length;
          const row = settings.getSharing().diagnostics;
          for (const kept of [
            row.installId,
            ...Object.values(row.phones).map((phone) => phone.installId),
          ])
            if (kept) seenIds.add(kept);
          let outcome: OutputReportOutcome | undefined;
          switch (op) {
            case "report":
              outcome = (await reports.send(REPORT)).outcome;
              break;
            case "record":
              sharing.record({ name: "main_agent_turn_end", data: { trigger: "captain" } });
              break;
            case "phone":
              sharing.recordPhone(
                PHONE,
                { name: "ios_launch", data: { device: "iphone" } },
                "0.1.0",
                1,
              );
              break;
            case "viewed":
              sharing.markViewed("diagnostics");
              break;
            case "on":
              try {
                sharing.setSwitch("diagnostics", true);
              } catch (caught) {
                if (!locked || !(caught instanceof PolicyLocked)) throw caught;
              }
              break;
            case "off":
              sharing.setSwitch("diagnostics", false);
              break;
            case "lock":
              locked = true;
              sharing.policyChanged();
              break;
            case "unlock":
              locked = false;
              sharing.policyChanged();
              break;
            case "accept":
              wire.accept = true;
              break;
            case "settle":
              await settle();
              break;
          }
          const added = wire.bodies.slice(before);
          const reported = added.filter((body) => payloadOf(body).name === "output_reported");
          if (op === "report") {
            const goes = !locked && destination !== null;
            const expected: OutputReportOutcome = locked
              ? "off"
              : destination === null
                ? "nowhere"
                : wire.accept
                  ? "sent"
                  : "failed";
            if (outcome !== expected) fail(at, `the outcome is ${outcome}, not ${expected}`);
            if (reported.length !== (goes ? 1 : 0))
              fail(at, `${reported.length} report bodies went`);
            const [body] = reported;
            if (body) {
              const payload = payloadOf(body);
              const id = String(payload.id);
              if (JSON.stringify(payload.data) !== JSON.stringify(REPORT_DATA))
                fail(at, `the report carried ${JSON.stringify(payload.data)}`);
              if (payload.website !== SITE) fail(at, `the report went to ${payload.website}`);
              if (!UUID_V4.test(id)) fail(at, `the report's ID ${id} is not a random UUID`);
              if (seenIds.has(id)) fail(at, `the report's ID ${id} was carried or kept before`);
              const now = settings.getSharing().diagnostics;
              if (id === now.installId) fail(at, "the report went under the install ID");
            }
          } else if (reported.length > 0) {
            fail(at, `a report went again on ${op}`);
          }
          for (const body of wire.bodies) seenIds.add(String(payloadOf(body).id));
          if (
            settings
              .getSharing()
              .diagnostics.pending.some((record) => record.name === "output_reported")
          )
            fail(at, "a report was kept to go later");
        }
      }
    }
    expect(wrong).toEqual([]);
    // Twice 1 + 10 + 100 + 1000 + 10000 sequences.
    expect(cases).toBe(22_222);
  });
});
