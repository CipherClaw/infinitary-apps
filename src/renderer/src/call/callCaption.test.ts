import { describe, expect, it } from "vitest";
import { type CaptionEvent, captioned, NO_CAPTIONS } from "./callCaption";

// The approved look's shared rule 4: "Words appear as heard and said; the
// recorded round then takes their place" (docs/live-voice.md, "The words").

const shown = (...events: CaptionEvent[]) => events.reduce(captioned, NO_CAPTIONS).shown;
const heard = (text: string): CaptionEvent => ({ kind: "heard", text });
const said = (text: string): CaptionEvent => ({ kind: "said", text });

describe("the words of a call", () => {
  it("shows what was heard, then what is said back as it comes, and starts over at the next words", () => {
    expect(shown(heard("How is the board?"))).toEqual({
      key: 1,
      you: "How is the board?",
      mate: "",
    });
    expect(shown(heard("How is the board?"), said("Three tasks "), said("are running."))).toEqual({
      key: 1,
      you: "How is the board?",
      mate: "Three tasks are running.",
    });
    expect(shown(heard("How is the board?"), said("All quiet."), heard("Thanks."))).toEqual({
      key: 2,
      you: "Thanks.",
      mate: "",
    });
  });

  it("joins words heard in pieces, part words included, and whole sentences with a space", () => {
    expect(shown(heard(" Show me the bo"), heard("ard"))?.you).toBe("Show me the board");
    expect(shown(heard("Wait."), heard("Show me the board."))?.you).toBe(
      "Wait. Show me the board.",
    );
  });

  it("gives its place to the recorded round, whose own words and answer come back only there", () => {
    const asked = [heard("Show me the board."), { kind: "round", spoken: true }] as const;
    expect(shown(...asked)).toBeNull();
    // The provider writes the words out after the request they became.
    expect(shown({ kind: "round", spoken: true }, heard("Show me the board."))).toBeNull();
    expect(shown(...asked, said("It is up."))).toBeNull();
    expect(shown(...asked, said("It is up."), heard("Thanks."))?.you).toBe("Thanks.");
  });

  it("still shows what is heard after a message typed during the call", () => {
    expect(shown({ kind: "round", spoken: false }, heard("And one more thing."))?.you).toBe(
      "And one more thing.",
    );
  });
});
