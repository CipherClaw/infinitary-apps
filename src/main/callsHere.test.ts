import type { CallLive } from "@shared/liveVoice";
import { describe, expect, it } from "vitest";
import { CallsOverLink, callsHere } from "./callsHere";

// The approved call plan has the person's other computers hold "the same call" as the first mate's
// own, which belongs to the window that started it and "ends when that window goes"
// (docs/live-voice.md). Over a paired connection the first mate's word of that end cannot arrive
// once the connection is gone, so a window kept its microphone on with nobody at the other end.

type Step =
  | { kind: "on" | "ended" | "audio"; link: 0 | 1; call: string }
  | { kind: "dropped"; link: 0 | 1 };

const STEPS: readonly Step[] = [
  { kind: "on", link: 0, call: "a" },
  { kind: "audio", link: 0, call: "a" },
  { kind: "ended", link: 0, call: "a" },
  { kind: "on", link: 0, call: "b" },
  { kind: "dropped", link: 0 },
  { kind: "on", link: 1, call: "c" },
  { kind: "dropped", link: 1 },
];

const LONGEST = 5;

function payload(step: Exclude<Step, { kind: "dropped" }>): CallLive {
  if (step.kind === "audio") return { kind: "audio", callId: step.call, pcm: "AAAA" };
  return step.kind === "on"
    ? { kind: "state", callId: step.call, state: "live" }
    : { kind: "state", callId: step.call, state: "ended", ended: "hung-up" };
}

function* orders(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const before of orders(length - 1)) for (const step of STEPS) yield [...before, step];
}

/** The calls on after these steps, read off the steps alone: the last word about a call, or its link's drop. */
function callsOn(steps: readonly Step[]): Set<string> {
  const on = new Set<string>();
  for (const call of ["a", "b", "c"]) {
    const last = steps.findLast((step) =>
      step.kind === "dropped"
        ? step.link === (call === "c" ? 1 : 0)
        : step.call === call && step.kind !== "audio",
    );
    if (last?.kind === "on") on.add(call);
  }
  return on;
}

describe("a call over a connection that closes", () => {
  it("allows the microphone exactly while a call is on over an open connection, in every order of up to five events on two connections", () => {
    let tried = 0;
    for (let length = 1; length <= LONGEST; length += 1)
      for (const steps of orders(length)) {
        tried += 1;
        const links = [new CallsOverLink(() => {}), new CallsOverLink(() => {})] as const;
        for (const step of steps)
          if (step.kind === "dropped") links[step.link].dropped();
          else links[step.link].heard(payload(step));
        const allowed = callsHere.live;
        for (const link of links) link.dropped();
        if (allowed !== callsOn(steps).size > 0)
          expect.fail(
            `microphone ${allowed ? "allowed" : "refused"} after ${JSON.stringify(steps)}`,
          );
        if (callsHere.live) expect.fail(`microphone still allowed after ${JSON.stringify(steps)}`);
      }
    expect(tried).toBe(7 + 7 ** 2 + 7 ** 3 + 7 ** 4 + 7 ** 5);
  });

  it("tells the window its call ended, once, and no other connection's call", () => {
    const heard: CallLive[][] = [[], []];
    const mine = new CallsOverLink((live) => heard[0]?.push(live));
    const other = new CallsOverLink((live) => heard[1]?.push(live));
    mine.heard({ kind: "state", callId: "a", state: "live" });
    other.heard({ kind: "state", callId: "c", state: "live" });
    mine.dropped();
    mine.dropped();
    expect(heard[0]).toEqual([
      { kind: "state", callId: "a", state: "live" },
      { kind: "state", callId: "a", state: "ended", ended: "listener-gone" },
    ]);
    expect(heard[1]).toEqual([{ kind: "state", callId: "c", state: "live" }]);
    other.dropped();
  });
});
