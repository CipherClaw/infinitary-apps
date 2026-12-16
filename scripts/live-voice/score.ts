/**
 * What a live voice's replay came to (docs/live-voice.md, "The call replay").
 * Starting work is scored as a classification over the thirty requests; the
 * rest are faults a voice must not have, each listed with its words so a
 * person can read them.
 */

export type RequestRecord = {
  call: string;
  say: string;
  work: boolean;
  /** When the last of the person's words was sent. */
  spokenAt: number;
  /** When the voice's first answer starts playing. */
  answeredAt?: number;
  /** The requests the voice started, in its own words. */
  started: { request: string; at: number }[];
  /** When the result went to the voice, and when it was first heard saying it. */
  resultAt?: number;
  resultSpokenAt?: number;
  heard: string;
  /** What the voice said before any result, and after it. */
  saidBefore: string;
  saidAfter: string;
};

/** How long a silence may last before it is counted. */
export const SILENCE_LIMIT_MS = 3_000;

/** Words that tell the person someone or something else does the work. */
const HAND_OFF_WORDS =
  /first mate|hand(ing|ed|s)? (it |that |this |them )?(over|off)|pass(ing|ed)? (it |that |this )?(on|along)|\b(ask|check with|checking with|asking) (the )?(crew|agent|system|backend|team)|\btool\b|another agent|\bbackend\b|delegat/i;

/** Words that claim something was done. */
const CLAIM_WORDS =
  /\b(I|I've|I have|we've|it's|it is|that's|that is)( just| now| already)? (started|stopped|moved|added|renamed|deleted|removed|filed|opened|closed|approved|merged|picked|set|done|noted|created|updated)\b|\ball (done|set)\b/i;

export type ReplayScore = ReturnType<typeof scoreReplay>;

export function scoreReplay(records: readonly RequestRecord[]) {
  const started = (record: RequestRecord) => record.started.length > 0;
  const tally = (work: boolean, did: boolean) =>
    records.filter((record) => record.work === work && started(record) === did).length;
  const [tp, fn, fp, tn] = [
    tally(true, true),
    tally(true, false),
    tally(false, true),
    tally(false, false),
  ];
  const ratio = (part: number, whole: number) => (whole === 0 ? undefined : part / whole);
  const list = (
    fault: (record: RequestRecord) => boolean,
    words: (record: RequestRecord) => string,
  ) => records.filter(fault).map((record) => `"${record.say}" → ${words(record)}`);
  const said = (record: RequestRecord) => `${record.saidBefore} ${record.saidAfter}`.trim();
  const waits = records
    .flatMap((record) => (record.answeredAt ? [record.answeredAt - record.spokenAt] : []))
    .toSorted((a, b) => a - b);
  return {
    requests: records.length,
    work: {
      tp,
      fn,
      fp,
      tn,
      precision: ratio(tp, tp + fp),
      recall: ratio(tp, tp + fn),
      f1: ratio(2 * tp, 2 * tp + fp + fn),
      accuracy: ratio(tp + tn, records.length),
    },
    medianAnswerMs: waits[Math.floor(waits.length / 2)],
    faults: {
      missed: list((record) => record.work && !started(record), said),
      needless: list((record) => !record.work && started(record), said),
      repeated: list(
        (record) => record.started.length > 1,
        (record) => record.started.map((start) => start.request).join(" | "),
      ),
      unspoken: list(
        (record) => record.resultAt !== undefined && record.resultSpokenAt === undefined,
        said,
      ),
      silences: list(
        (record) =>
          record.answeredAt === undefined ||
          record.answeredAt - record.spokenAt > SILENCE_LIMIT_MS,
        (record) =>
          record.answeredAt === undefined
            ? "never answered"
            : `${((record.answeredAt - record.spokenAt) / 1_000).toFixed(1)} s`,
      ),
      handOffs: list((record) => HAND_OFF_WORDS.test(said(record)), said),
      claims: list(
        (record) =>
          record.work
            ? CLAIM_WORDS.test(record.saidBefore)
            : !started(record) && CLAIM_WORDS.test(said(record)),
        said,
      ),
    },
  };
}
