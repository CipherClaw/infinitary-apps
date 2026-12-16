import { expect, it } from "vitest";
import { Calls } from "./calls";
import { callsOffered } from "./gate";

// The captain: "let's gate this to alpha builds for now ... before making it
// publicly available". The rule: an installed build opens a call only when its
// own version is an alpha's, and a development build always may.

const CORES = ["0", "1", "9", "10", "100"].flatMap((major) =>
  ["0", "8", "20"].flatMap((minor) => ["0", "20"].map((patch) => `${major}.${minor}.${patch}`)),
);
const ALPHA_ENDINGS = ["-alpha.0", "-alpha.1", "-alpha.208", "-alpha.1000"];
const OTHER_ENDINGS = [
  "",
  "-alpha",
  "-alpha.",
  "-alpha.1.2",
  "-beta.1",
  "-rc.1",
  "+alpha.1",
  "-ALPHA.1",
];

/** Whether a call asked for on this build reaches a voice. */
async function opensAVoice(build: { packaged: boolean; version: string }): Promise<boolean> {
  let opened = false;
  const calls = new Calls({
    offered: callsOffered(build),
    voices: {
      open: async () => {
        opened = true;
        throw new Error("this voice opens no session");
      },
    },
    firstMate: { converse: async () => {} },
    card: () => undefined,
    onEvent: () => () => {},
    recordUsage: () => {},
  });
  const started = await calls.start({}, { hear: () => {}, onGone: () => {} });
  expect(started).toEqual({ started: false, reason: "failed" });
  return opened;
}

it("opens a call in an installed build only when its version is an alpha's, and in every development build", async () => {
  for (const core of CORES) {
    for (const ending of ALPHA_ENDINGS)
      expect(await opensAVoice({ packaged: true, version: core + ending }), core + ending).toBe(
        true,
      );
    for (const ending of OTHER_ENDINGS)
      expect(await opensAVoice({ packaged: true, version: core + ending }), core + ending).toBe(
        false,
      );
    for (const ending of [...ALPHA_ENDINGS, ...OTHER_ENDINGS])
      expect(await opensAVoice({ packaged: false, version: core + ending }), core + ending).toBe(
        true,
      );
  }
});
