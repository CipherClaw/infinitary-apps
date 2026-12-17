import { CALL_AUDIO_IN_RATE } from "@shared/liveVoice";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { endCall, holdMicrophoneOpen, startCall, toggleMute, useCallStore } from "./callController";
import { clearCallStage, openMicrophone, settled, stage, stubCallStage } from "./callTestKit";

/**
 * The call's microphone rule (docs/live-voice.md, "Audio" and "Mute"; the
 * ask: "the microphone's release at hang-up", and the approved look's "Mute
 * stops the window sending your voice"):
 *
 * 1. Whenever the window shows no call, every microphone it opened is
 *    released, and no call is left on at the first mate's computer.
 * 2. Nothing the captain says is sent unless the window shows a call that is
 *    on and not muted, or the dictation key holds its microphone open.
 *
 * A bounded check: every order of up to 8 of the events below on the real
 * controller and capture, over a first mate's computer that holds one call
 * at a time and a microphone that opens when the order says so.
 */

type Step =
  | "press call"
  | "the computer takes the call"
  | "the voice answers"
  | "the microphone opens"
  | "the microphone is refused"
  | "press end"
  | "press mute"
  | "hold the key"
  | "release the key"
  | "the provider closes"
  | "speak";

const STEPS: Step[] = [
  "press call",
  "the computer takes the call",
  "the voice answers",
  "the microphone opens",
  "the microphone is refused",
  "press end",
  "press mute",
  "hold the key",
  "release the key",
  "the provider closes",
  "speak",
];
const BOUND = 8;

/** 100 ms of a loud voice: one whole piece, so whatever leaves leaves at once. */
const SPEECH = new Float32Array(CALL_AUDIO_IN_RATE / 10).fill(0.5);
const SILENCE = /^A*=*$/;

beforeAll(stubCallStage);
afterAll(() => vi.unstubAllGlobals());

/** Whether the step can happen now: a person cannot press End with no call on screen. */
function possible(step: Step): boolean {
  const { state, muted, heldOpen } = useCallStore.getState();
  if (step === "press call") return state === "idle";
  if (step === "press end" || step === "press mute") return state !== "idle";
  if (step === "hold the key") return muted && !heldOpen;
  if (step === "release the key") return heldOpen;
  if (step === "the computer takes the call") return stage.computer.asked.length > 0;
  if (step === "the voice answers") return Boolean(stage.computer.call?.opening);
  if (step === "the provider closes") return stage.computer.call !== null;
  if (step === "speak") return stage.heard.length > 0;
  return stage.waiting.length > 0;
}

function take(step: Step): void {
  if (step === "press call") void startCall();
  else if (step === "press end") endCall();
  else if (step === "press mute") toggleMute();
  else if (step === "hold the key") holdMicrophoneOpen(true);
  else if (step === "release the key") holdMicrophoneOpen(false);
  else if (step === "the computer takes the call") stage.computer.take();
  else if (step === "the voice answers") stage.computer.answer();
  else if (step === "the provider closes")
    stage.computer.end(stage.computer.call?.id ?? "", "provider-closed");
  else if (step === "speak") for (const listen of stage.heard) listen(SPEECH);
  else if (step === "the microphone is refused")
    stage.waiting.shift()?.reject(new Error("refused"));
  else openMicrophone();
}

/** Takes the steps in order, checking the rule after each; answers what can happen next. */
async function run(steps: readonly Step[]): Promise<Step[]> {
  clearCallStage();
  for (const [at, step] of steps.entries()) {
    const context = steps.slice(0, at + 1).join(", ");
    const before = useCallStore.getState();
    const sent = stage.computer.spoken.length;
    take(step);
    await settled();
    const words = stage.computer.spoken.slice(sent).filter((pcm) => !SILENCE.test(pcm));
    const mayHear =
      step === "speak" && before.state === "live" && (!before.muted || before.heldOpen);
    expect(words.length, `${context}: words sent`).toBe(mayHear ? 1 : 0);
    const now = useCallStore.getState();
    if (now.state !== "idle") continue;
    expect(stage.tracks.filter((track) => track.live).length, `${context}: open microphones`).toBe(
      0,
    );
    expect(stage.computer.call, `${context}: a call left on`).toBeNull();
    expect(now.problem, context).not.toBe("busy");
  }
  return STEPS.filter(possible);
}

/** Ends whatever the order left on, so the next starts from no call. */
async function clear(): Promise<void> {
  endCall();
  stage.computer.take();
  stage.computer.answer();
  for (const asked of stage.waiting.splice(0)) asked.reject(new Error("over"));
  await settled();
}

it(`releases the microphone with the call and sends only what an open one hears, in every order of up to ${BOUND} events`, async () => {
  let orders = 0;
  let grown: Step[][] = [["press call"]];
  while (grown.length > 0) {
    const longer: Step[][] = [];
    for (const steps of grown) {
      const next = await run(steps);
      await clear();
      orders++;
      if (steps.length < BOUND) for (const step of next) longer.push([...steps, step]);
    }
    grown = longer;
  }
  // Counted, so a change that stops most orders from being tried fails here.
  expect(orders).toBeGreaterThan(4_000);
  // Trying every order takes 1 to 3 seconds alone and over 8 on a busy machine, past the default 5.
}, 60_000);
