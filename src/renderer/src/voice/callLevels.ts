/**
 * The two voices of a call as the window hears them now, read from the
 * call controls' canvas loops and written by whoever holds the call's audio
 * (call/callController.ts). Kept off the React store, as `liveVoiceLevel`
 * is, so a call does not reconcile the shell on every sample.
 */
export type CallLevels = {
  /** The captain's voice, 0 to 1: 0 while muted. */
  captain: number;
  /** The first mate's voice, 0 to 1. */
  firstMate: number;
  /** The first mate's speech is playing, its quiet moments included. */
  speaking: boolean;
};

const SILENT: CallLevels = { captain: 0, firstMate: 0, speaking: false };

let source: (() => CallLevels) | null = null;

export function setCallLevels(read: (() => CallLevels) | null): void {
  source = read;
}

export function readCallLevels(): CallLevels {
  return source?.() ?? SILENT;
}

/** The loudness of one stretch of samples, scaled into a lively 0 to 1 as dictation's is. */
export function loudness(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.min(1, Math.sqrt(sum / samples.length) * 4);
}
