import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ALREADY_UNDER_WAY, CALL_SETUP, wholeResult } from "../prompts/liveVoiceCall";
import { appendPieces, openGptLiveVoice } from "./gptLiveVoice";
import { HeardTurns } from "./heardTurns";
import { openSocket, type VoiceSession } from "./voiceSession";
import { VoiceStandIn } from "./voiceStandIn";

/**
 * INF-13679: a request spoken to GPT-Live is started once, in the captain's
 * own words. GPT-Live marks the moment it needs work and says nothing of
 * what was asked, and takes at most 500 tokens in one append.
 */

let standIn: VoiceStandIn;
let session: VoiceSession;
let work: { id: string; request: string }[];
let spoken: Buffer[];
let heardFrom: string;

beforeEach(async () => {
  standIn = new VoiceStandIn();
  await standIn.start();
  work = [];
  spoken = [];
  heardFrom = "";
  const quiet = () => {};
  session = await openGptLiveVoice({
    socket: openSocket(`${standIn.openAi}/live/sessions`, {}),
    model: "gpt-live-1.1",
    setup: CALL_SETUP,
    events: {
      audio: (pcm) => spoken.push(pcm),
      cut: quiet,
      heard: (text) => {
        heardFrom += text;
      },
      said: quiet,
      work: (call) => work.push(call),
      usage: quiet,
      closed: quiet,
    },
  });
});

afterEach(async () => {
  session.close();
  await standIn.stop();
});

const requests = () => work.map((call) => call.request);
const told = () =>
  standIn.received
    .filter((message) => message.type === "session.commentary.append")
    .map((message) => message.content);

it("starts one request when the voice marks the same words twice, and tells it the work is under way", async () => {
  standIn.askForWork("Merge the footer fix.");
  await vi.waitFor(() => expect(requests()).toEqual(["Merge the footer fix."]), {
    timeout: 4_000,
  });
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
  expect(requests()).toEqual(["Merge the footer fix."]);
});

// A real GPT-Live call lost a request whose answer an earlier result took the place of.
it("tells an earlier result only once the voice has taken up what the captain is asking", async () => {
  standIn.askForWork("Start a fix for this one.");
  await vi.waitFor(() => expect(work).toHaveLength(1), { timeout: 4_000 });
  standIn.captainSays("How many tasks are open?");
  await vi.waitFor(() => expect(heardFrom).toContain("How many"), { timeout: 4_000 });
  session.sendResult(work[0]?.id ?? "", "The fix is under way.", true);
  // Longer than the pause after which an answer that marks nothing counts as over.
  await new Promise((done) => setTimeout(done, 1_500));
  expect(told()).toEqual([]);
  standIn.markAgain();
  await vi.waitFor(() => expect(told()).toEqual([wholeResult("The fix is under way.")]), {
    timeout: 1_000,
  });
  await vi.waitFor(
    () => expect(requests()).toEqual(["Start a fix for this one.", "How many tasks are open?"]),
    { timeout: 4_000 },
  );
});

// A real GPT-Live call stayed silent at a question asked over work under way, then guessed its answer.
it("starts the work itself when the voice lets the captain's words pass, then tells each result in order", async () => {
  standIn.askForWork("Start a fix for this one.");
  await vi.waitFor(() => expect(work).toHaveLength(1), { timeout: 4_000 });
  standIn.captainSays("How many tasks are open?");
  await vi.waitFor(() => expect(heardFrom).toContain("How many"), { timeout: 4_000 });
  const id = work[0]?.id ?? "";
  session.sendResult(id, "The fix is under way.", true);
  session.sendResult(id, "It has its own branch.", true);
  await vi.waitFor(
    () =>
      expect(told()).toEqual(["The fix is under way.", "It has its own branch."].map(wholeResult)),
    { timeout: 6_000 },
  );
  expect(requests()).toEqual(["Start a fix for this one.", "How many tasks are open?"]);
  session.sendResult(work[1]?.id ?? "", "Three tasks are open.", true);
  await vi.waitFor(() => expect(told()).toHaveLength(3), { timeout: 6_000 });
  // OpenAI knows only the ids of marks it made itself.
  expect(
    standIn.received.findLast((message) => message.type === "session.commentary.append"),
  ).toMatchObject({ content: wholeResult("Three tasks are open."), delegation_id: null });
}, 15_000);

it("waits for the captain to finish a long request before it starts that work itself", async () => {
  standIn.askForWork("Start a fix for this one.");
  await vi.waitFor(() => expect(work).toHaveLength(1), { timeout: 4_000 });
  standIn.captainSays("Move");
  await vi.waitFor(() => expect(heardFrom).toContain("Move"), { timeout: 4_000 });
  session.sendResult(work[0]?.id ?? "", "The fix is under way.", true);
  // One word each 400 ms, as slow speech arrives, goes on past the four seconds a result waits.
  for (const word of "the dark mode task first then rename it and tell me who has it".split(" ")) {
    standIn.captainSays(` ${word}`);
    await new Promise((done) => setTimeout(done, 400));
  }
  expect(told()).toEqual([]);
  await vi.waitFor(() => expect(told()).toEqual([wholeResult("The fix is under way.")]), {
    timeout: 4_000,
  });
  expect(requests()).toEqual([
    "Start a fix for this one.",
    "Move the dark mode task first then rename it and tell me who has it",
  ]);
}, 15_000);

it("keeps the session moving before the microphone starts, and takes none of its silence for speech", async () => {
  // The stand-in answers each piece of audio with silence, as OpenAI does.
  await vi.waitFor(
    () =>
      expect(
        standIn.received.filter((message) => message.type === "session.input_audio.append").length,
      ).toBeGreaterThanOrEqual(3),
    { timeout: 4_000 },
  );
  standIn.say("On it.");
  await vi.waitFor(() => expect(spoken).toHaveLength(1), { timeout: 4_000 });
  expect(spoken[0]?.some((byte) => byte !== 0)).toBe(true);
});

it("says a result while the captain's microphone is muted", async () => {
  // The microphone's last piece before the mute; from then on it sends nothing.
  session.sendAudio(Buffer.alloc(3_200));
  session.sendResult("missed-0", "The footer fix is in.", true);
  await vi.waitFor(() => expect(told()).toHaveLength(1), { timeout: 4_000 });
  await vi.waitFor(() => expect(spoken).toHaveLength(1), { timeout: 4_000 });
  expect(spoken[0]?.some((byte) => byte !== 0)).toBe(true);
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

it("leaves out small talk the voice has answered", () => {
  const heard = conversation(
    ["captain", "Hang on a second.", 1_400, 2_400],
    ["voice", "Sure.", 2_600, 3_000],
    ["captain", "Approve this.", 5_400, 6_000],
  );
  expect(heard.take(6_200)).toBe("Approve this.");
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
 * captain speaks on, after a pause or later, the voice answers, asks or listens,
 * and it marks now or a moment late.
 */
it("puts no word of the captain's in two requests, whatever the order of speech and marks", () => {
  const EVENTS = [
    "on",
    "pause",
    "later",
    "answers",
    "asks",
    "listens",
    "mark",
    "late mark",
  ] as const;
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
      const start = at + (event === "on" ? 100 : event === "later" ? 3_000 : 1_500);
      at = start + 400;
      if (event === "on" || event === "pause" || event === "later")
        heard.add("captain", ` w${words++}`, start, at);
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
  expect(orders).toBe((8 ** 7 - 1) / 7);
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
