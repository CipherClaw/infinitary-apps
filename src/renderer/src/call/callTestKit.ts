import type { CallEnd, CallLive, CallStarted } from "@shared/liveVoice";
import { vi } from "vitest";

/**
 * A call's two outside ends for the window's tests: the first mate's
 * computer, which takes a call, answers it and ends it when a test says so,
 * and a microphone that opens when a test says so. The controller and the
 * capture between them are the real ones.
 */

type Asked<T> = { resolve: (value: T) => void; reject: (reason: Error) => void };

/** The first mate's computer: one call at a time, as `Calls` keeps it (src/core/call/calls.ts). */
export class CallComputer {
  listeners = new Set<(live: CallLive) => void>();
  /** Calls asked for that have not reached it yet. */
  asked: Asked<CallStarted>[] = [];
  call: { id: string; opening: Asked<CallStarted> | null } | null = null;
  calls = 0;
  spoken: string[] = [];

  push(live: CallLive) {
    for (const listener of [...this.listeners]) listener(live);
  }
  start(): Promise<CallStarted> {
    return new Promise((resolve, reject) => this.asked.push({ resolve, reject }));
  }
  take() {
    const asked = this.asked.shift();
    if (!asked) return;
    if (this.call) return asked.resolve({ started: false, reason: "busy" });
    const id = `call-${++this.calls}`;
    this.call = { id, opening: asked };
    this.push({ kind: "state", callId: id, state: "connecting" });
  }
  answer() {
    const call = this.call;
    if (!call?.opening) return;
    call.opening.resolve({ started: true, callId: call.id });
    call.opening = null;
    this.push({ kind: "state", callId: call.id, state: "live" });
  }
  end(id: string, ended: CallEnd) {
    const call = this.call;
    if (call?.id !== id) return;
    this.call = null;
    this.push({ kind: "state", callId: id, state: "ended", ended });
    call.opening?.resolve({ started: false, reason: ended });
  }
}

export type CallStage = {
  computer: CallComputer;
  /** Microphones asked for and not open yet. */
  waiting: Asked<MediaStream>[];
  tracks: { live: boolean }[];
  /** Each open capture's ear. */
  heard: ((frame: Float32Array) => void)[];
};

const empty = (): CallStage => ({
  computer: new CallComputer(),
  waiting: [],
  tracks: [],
  heard: [],
});

/** The call the window talks to now. Read it through this object: `clearCallStage` empties it. */
export const stage: CallStage = empty();

export function clearCallStage(): void {
  Object.assign(stage, empty());
}

export function openMicrophone(): void {
  const track = { live: true };
  stage.tracks.push(track);
  const stop = () => {
    track.live = false;
  };
  stage.waiting.shift()?.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
}

/** Stands the stage in for the window's voice API, its microphone and its audio graph. */
export function stubCallStage(): void {
  class Node {
    port = {
      set onmessage(listen: (event: { data: Float32Array }) => void) {
        stage.heard.push((data) => listen({ data }));
      },
    };
    gain = { value: 1 };
    connect() {}
  }
  class Context {
    audioWorklet = { addModule: async () => {} };
    destination = {};
    createMediaStreamSource = () => new Node();
    createGain = () => new Node();
    resume = async () => {};
    close = async () => {};
  }
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("AudioWorkletNode", Node);
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () =>
        new Promise<MediaStream>((resolve, reject) => stage.waiting.push({ resolve, reject })),
    },
  });
  const page = Object.assign(new EventTarget(), {
    infinitary: {
      keyboard: { onTaken: () => () => {} },
      voice: {
        onCall: (listener: (live: CallLive) => void) => {
          const { listeners } = stage.computer;
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        callStart: () => stage.computer.start(),
        callAudio: async (_id: string, pcm: string) => void stage.computer.spoken.push(pcm),
        callCard: async () => {},
        callEnd: async (id: string) => stage.computer.end(id, "hung-up"),
        micAccess: async () => "granted",
      },
    },
  });
  vi.stubGlobal("window", page);
}

export const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
