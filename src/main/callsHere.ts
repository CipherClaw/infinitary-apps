import { type CallLive, callLiveSchema } from "@shared/liveVoice";

/**
 * Whether a call with the first mate is on in a window of this program
 * (docs/live-voice.md, "Audio"), read from the call's own state pushes as
 * they pass on their way to the window: the microphone is allowed while one
 * is on, as it is while dictation is on.
 */
class CallsHere {
  private readonly on = new Set<string>();

  heard(payload: unknown): void {
    const live = callLiveSchema.safeParse(payload);
    if (!live.success || live.data.kind !== "state") return;
    if (live.data.state === "ended") this.on.delete(live.data.callId);
    else this.on.add(live.data.callId);
  }

  get live(): boolean {
    return this.on.size > 0;
  }
}

export const callsHere = new CallsHere();

/**
 * The calls one connection to the first mate carries. The first mate ends a
 * call when its connection goes, but its word of that end has no connection
 * left to come by, so the window's side ends it here: the window stops
 * listening and the microphone is no longer allowed for it.
 */
export class CallsOverLink {
  private readonly on = new Set<string>();

  constructor(private readonly toWindow: (live: CallLive) => void) {}

  /** A push for a call, on its way to the window that started it. */
  heard(payload: unknown): void {
    const live = callLiveSchema.safeParse(payload);
    if (!live.success) return;
    if (live.data.kind === "state") {
      if (live.data.state === "ended") this.on.delete(live.data.callId);
      else this.on.add(live.data.callId);
    }
    this.say(live.data);
  }

  /** The connection closed: every call it carried ended with it. */
  dropped(): void {
    const ended = [...this.on];
    this.on.clear();
    for (const callId of ended)
      this.say({ kind: "state", callId, state: "ended", ended: "listener-gone" });
  }

  private say(live: CallLive): void {
    callsHere.heard(live);
    this.toWindow(live);
  }
}
