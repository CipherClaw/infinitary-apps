import { CALL_AUDIO_IN_RATE, type CallEnd } from "@shared/liveVoice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followDictationKey } from "../app/dictationKey";
import { callFirstMate } from "../app/shellCommands";
import { useShellStore } from "../app/store";
import { type CallProblem, endCall, startCall, toggleMute, useCallStore } from "./callController";
import { clearCallStage, openMicrophone, settled, stage, stubCallStage } from "./callTestKit";

// The approved look's rules for Mute and for a call that ends by itself
// (docs/live-voice.md, "Mute" and "A call that ends by itself").

const defaultShell = useShellStore.getState();
let unfollow = () => {};

beforeEach(() => {
  stubCallStage();
  clearCallStage();
  useShellStore.setState({ callsShown: true });
  unfollow = followDictationKey();
});
afterEach(async () => {
  endCall();
  await settled();
  unfollow();
  useCallStore.setState({ problem: null });
  useShellStore.setState(defaultShell, true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function onACall(call: () => unknown = startCall): Promise<void> {
  void call();
  await settled();
  stage.computer.take();
  stage.computer.answer();
  await settled();
  openMicrophone();
  await settled();
  expect(useCallStore.getState().state).toBe("live");
}

const call = () => {
  const { muted, heldOpen } = useCallStore.getState();
  return { muted, heldOpen };
};

// The approved look gives the dictation key to the call, so a recording would have no key left to stop it.
it("starts no call while a recording runs", async () => {
  useShellStore.setState({ recording: true });
  callFirstMate();
  await settled();
  expect(useCallStore.getState().state).toBe("idle");
  useShellStore.setState({ recording: false });
  await onACall(callFirstMate);
});

describe("the dictation key on a call", () => {
  let now = 0;
  const key = (type: "keydown" | "keyup", code = "AltRight") =>
    window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }));

  beforeEach(() => {
    now = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    useShellStore.setState({ dictation: { enabled: true, key: "AltRight" } });
  });

  it("mutes and unmutes with a tap, and opens a muted microphone only while held", async () => {
    await onACall();
    key("keydown");
    key("keyup");
    expect(call()).toEqual({ muted: true, heldOpen: false });

    key("keydown");
    expect(call()).toEqual({ muted: true, heldOpen: true });
    now += 2_000;
    key("keyup");
    expect(call()).toEqual({ muted: true, heldOpen: false });

    key("keydown");
    key("keyup");
    expect(call()).toEqual({ muted: false, heldOpen: false });
  });

  it("closes a held microphone when another key makes the press a shortcut", async () => {
    await onACall();
    toggleMute();
    key("keydown");
    key("keydown", "MetaLeft");
    expect(call()).toEqual({ muted: true, heldOpen: false });
    key("keyup");
    expect(call()).toEqual({ muted: true, heldOpen: false });
  });

  it("starts no dictation when the call ends under a held key", async () => {
    const record = vi.fn();
    useShellStore.setState({ startRecording: record });
    await onACall();
    key("keydown");
    endCall();
    key("keydown");
    key("keyup");
    expect(record).not.toHaveBeenCalled();
  });
});

it("sends a second of silence after a mute, so the voice answers words said just before it, then nothing", async () => {
  await onACall();
  toggleMute();
  const frame = new Float32Array(CALL_AUDIO_IN_RATE / 10).fill(0.5);
  for (let i = 0; i < 30; i++) for (const listen of stage.heard) listen(frame);
  // 10 pieces of 100 ms, each 1,600 samples of two zero bytes.
  expect(stage.computer.spoken).toEqual(Array(10).fill(btoa("\0".repeat(3_200))));
});

// The last is what a joined computer's window hears when its connection to
// the first mate's computer drops (INF-13680).
it.each<[CallEnd, CallProblem]>([
  ["provider-closed", "dropped"],
  ["failed", "dropped"],
  ["listener-gone", "dropped"],
])("says a call that ends by itself with %s was %s", async (reason, problem) => {
  await onACall();
  stage.computer.end("call-1", reason);
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem });
});

it("says why a call never came on, and nothing after the captain's own hang-up", async () => {
  void startCall();
  await settled();
  stage.computer.take();
  stage.computer.end("call-1", "unavailable");
  await settled();
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: "unavailable" });

  void startCall();
  await settled();
  stage.computer.take();
  stage.computer.end("call-2", "failed");
  await settled();
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: "not-started" });

  clearCallStage();
  await onACall();
  endCall();
  expect(useCallStore.getState().problem).toBeNull();
});

// The look's rule that Call with no model picked opens Settings, when the call's end arrives
// before the answer to its start.
it("says no model is picked when the call's end arrives before the answer to its start", async () => {
  const refused = startCall();
  await settled();
  stage.computer.take();
  stage.computer.end("call-1", "no-model");
  expect(await refused).toBe("no-model");
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: null });
});
