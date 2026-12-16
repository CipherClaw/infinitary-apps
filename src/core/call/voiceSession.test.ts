import { expect, it } from "vitest";
import { upsampler } from "./voiceSession";

/**
 * INF-13679: OpenAI's voices take speech at 24 kHz and the window sends it
 * at 16, in pieces of any size.
 * The rule: the voice hears the same speech however it was cut into pieces.
 * Every way to cut twelve samples runs on the real code.
 */
it("turns 16 kHz speech into the same 24 kHz speech however it is cut", () => {
  const samples = [0, 300, -600, 900, 30_000, -30_000, 12, 7, -3, 0, 4_500, 4_800];
  const bytes = (values: readonly number[]) => {
    const pcm = Buffer.alloc(values.length * 2);
    for (const [i, value] of values.entries()) pcm.writeInt16LE(value, i * 2);
    return pcm;
  };
  // Three new samples for every two old ones, each on the line between its neighbors.
  const expected = [
    0, 200, 0, -600, 400, 10_600, 30_000, -10_000, -19_996, 12, 9, 4, -3, -1, 1_500, 4_500, 4_700,
  ];
  for (let cuts = 0; cuts < 2 ** (samples.length - 1); cuts++) {
    const faster = upsampler();
    const heard: Buffer[] = [];
    let piece: number[] = [];
    for (const [i, value] of samples.entries()) {
      piece.push(value);
      if ((cuts >> i) & 1 || i === samples.length - 1) {
        heard.push(faster(bytes(piece)));
        piece = [];
      }
    }
    const made = Buffer.concat(heard);
    expect([...new Int16Array(made.buffer, made.byteOffset, made.length / 2)]).toEqual(expected);
  }
});
