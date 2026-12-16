import { expect, it, vi } from "vitest";
import { ALREADY_UNDER_WAY, CALL_SETUP } from "../prompts/liveVoiceCall";
import { appendPieces, openGptLiveVoice } from "./gptLiveVoice";
import { HeardTurns } from "./heardTurns";
import { openSocket } from "./voiceSession";
import { VoiceStandIn } from "./voiceStandIn";

/**
 * INF-13679: a request spoken to GPT-Live is started once, in the captain's
 * own words. GPT-Live marks the moment it needs work and says nothing of
 * what was asked, and takes at most 500 tokens in one append.
 */

it("starts one request when the voice marks the same words twice, and tells it the work is under way", async () => {
  const standIn = new VoiceStandIn();
  await standIn.start();
  const work: string[] = [];
  const quiet = () => {};
  const session = await openGptLiveVoice({
    socket: openSocket(`${standIn.openAi}/live/sessions`, {}),
    model: "gpt-live-1.1",
    setup: CALL_SETUP,
    events: {
      audio: quiet,
      cut: quiet,
      heard: quiet,
      said: quiet,
      work: (call) => work.push(call.request),
      usage: quiet,
      closed: quiet,
    },
  });
  try {
    standIn.askForWork("Merge the footer fix.");
    await vi.waitFor(() => expect(work).toEqual(["Merge the footer fix."]), { timeout: 4_000 });
    const again = standIn.markAgain();
    const note = await vi.waitFor(
      () => {
        const found = standIn.received.find((message) => message.delegation_id === again);
        if (!found) throw new Error("the second mark was never answered");
        return found;
      },
      { timeout: 4_000 },
    );
    expect(note).toMatchObject({ type: "session.thinking.append", content: ALREADY_UNDER_WAY });
    expect(work).toEqual(["Merge the footer fix."]);
  } finally {
    session.close();
    await standIn.stop();
  }
});

/** A conversation as the transcript gives it: who, the words, and when they start and end. */
function conversation(...turns: ["captain" | "voice", string, number, number][]): HeardTurns {
  const heard = new HeardTurns();
  for (const [who, text, start, end] of turns) heard.add(who, text, start, end);
  return heard;
}

it("reads a request as the captain's words since the voice last told them something", () => {
  const heard = conversation(
    ["captain", "Can you hear me?", 0, 900],
    ["voice", "Loud and clear, go ahead.", 1_200, 2_400],
    ["captain", "Start a fix", 4_000, 4_800],
    ["voice", "Mm-hmm.", 4_900, 5_100],
    ["captain", "for the sign-in card.", 6_000, 7_000],
  );
  expect(heard.take(7_100)).toBe("Start a fix for the sign-in card.");
});

it("keeps the captain's answer to a question with what they first asked", () => {
  const heard = conversation(
    ["captain", "Rename the task.", 0, 900],
    ["voice", "Sure, what should I call it?", 1_200, 2_400],
    ["captain", "Fix the footer.", 4_000, 4_800],
  );
  expect(heard.take(5_000)).toBe("Rename the task. Fix the footer.");
});

it("keeps words said right after a request for the next one", () => {
  const heard = conversation(["captain", "Merge the footer fix.", 0, 1_000]);
  expect(heard.take(1_000)).toBe("Merge the footer fix.");
  heard.add("captain", " Wait, the sign-in one.", 1_200, 2_000);
  expect(heard.take(2_100)).toBe("Wait, the sign-in one.");
});

/**
 * The rule: no word the captain said is ever in two requests, so no request
 * starts twice. Every order of up to six events runs on the real code: the
 * captain speaks on or after a pause, the voice answers, asks or listens,
 * and it marks now or a moment late.
 */
it("puts no word of the captain's in two requests, whatever the order of speech and marks", () => {
  const EVENTS = ["on", "pause", "answers", "asks", "listens", "mark", "late mark"] as const;
  let orders = 0;
  const run = (events: readonly (typeof EVENTS)[number][]) => {
    const heard = new HeardTurns();
    const taken: string[] = [];
    let at = 0;
    let words = 0;
    for (const event of events) {
      if (event === "mark" || event === "late mark") {
        const request = heard.take(event === "mark" ? at : at - 1_000);
        if (request) taken.push(...request.split(/\s+/));
        continue;
      }
      const start = at + (event === "on" ? 100 : 1_500);
      at = start + 400;
      if (event === "on" || event === "pause") heard.add("captain", ` w${words++}`, start, at);
      else if (event === "answers") heard.add("voice", "It is on your screen now.", start, at);
      else if (event === "asks") heard.add("voice", "Which of the two cards?", start, at);
      else heard.add("voice", "Mm-hmm.", start, at);
    }
    orders += 1;
    if (new Set(taken).size !== taken.length)
      throw new Error(`${events.join(", ")} took a word twice: ${taken.join(" ")}`);
  };
  const every = (events: (typeof EVENTS)[number][]) => {
    run(events);
    if (events.length < 6) for (const event of EVENTS) every([...events, event]);
  };
  every([]);
  expect(orders).toBe((7 ** 7 - 1) / 6);
});

/**
 * The rule: a result sent in pieces is the whole result, in pieces the voice
 * takes. Every text of up to seven characters from one of each kind the cut
 * looks at runs on the real code, at every limit from the largest character
 * to the whole text.
 */
it("cuts a result into pieces that fit and join back to it exactly", () => {
  const CHARACTERS = ["a", " ", ".", "é", "漢", "🚀"];
  let texts = 0;
  const every = (text: string, left: number) => {
    texts += 1;
    for (let limit = 4; limit <= 12; limit++) {
      const pieces = appendPieces(text, limit);
      if (
        pieces.join("") !== text ||
        pieces.some((piece) => piece === "" || Buffer.byteLength(piece) > limit)
      )
        throw new Error(`"${text}" at ${limit}: ${JSON.stringify(pieces)}`);
    }
    if (left > 0) for (const character of CHARACTERS) every(text + character, left - 1);
  };
  every("", 7);
  expect(texts).toBe((6 ** 8 - 1) / 5);
});
