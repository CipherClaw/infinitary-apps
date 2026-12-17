import { AUTOMATIC_SUMMARY_TOKENS, type SummaryPoint } from "@shared/summaryPoint";
import type { SessionCompaction, SessionSpec } from "./session";

/** Captain’s INF-447 ruling: the app's own summary point, which Settings → Intelligence can change (INF-6693). */
export const SESSION_COMPACTION_TOKENS = AUTOMATIC_SUMMARY_TOKENS;

/**
 * The one automatic summary rule every Pi conversation of the first mate and
 * the crew carries (INF-6693): summarize at `SESSION_COMPACTION_TOKENS`, or
 * before a request would cross the model's first usable price step, where
 * every input token costs more, when that comes sooner. Claude sessions take
 * the same point through the client's own window (`claudeCompactionSettings`).
 */
export const SESSION_COMPACTION = {
  maxContextTokens: SESSION_COMPACTION_TOKENS,
  belowPriceStep: true,
} as const satisfies SessionCompaction;

/**
 * Automatic's rule for a session served `unservedTokens` fewer tokens of tool
 * text than the same session served tools (`unservedToolTokens`): its point
 * comes that much sooner, so it summarizes after the same work as a tools
 * session and keeps its smaller start on every call (INF-9709's plan, part
 * summary-point). A price step is a price on the tokens actually sent, so it
 * stays where it is.
 */
export function automaticCompaction(unservedTokens: number): SessionCompaction {
  if (unservedTokens <= 0) return SESSION_COMPACTION;
  return { ...SESSION_COMPACTION, maxContextTokens: SESSION_COMPACTION_TOKENS - unservedTokens };
}

/**
 * The rule for the person's Settings choice: Automatic is the app's own rule
 * for what the session was served (`automatic`); a number is a ceiling that
 * wins over price steps (the captain's answer on INF-6693's plan), and stays
 * as the person set it; each model's limit states nothing, so Pi's trigger
 * and the Claude client's own window apply.
 */
export function summaryCompaction(
  point: SummaryPoint,
  automatic: SessionCompaction = SESSION_COMPACTION,
): SessionCompaction {
  if (point === "automatic") return automatic;
  if (point === "model") return {};
  return { maxContextTokens: point };
}

/**
 * The rule a spec carries now: a live one is read at each Pi prompt and when
 * a Claude session attaches, so a changed setting reaches a conversation
 * already open.
 */
export function compactionNow(
  compaction: SessionSpec["compaction"],
): SessionCompaction | undefined {
  return typeof compaction === "function" ? compaction() : compaction;
}
