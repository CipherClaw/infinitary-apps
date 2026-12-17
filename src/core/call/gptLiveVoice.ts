import { WebSocket } from "ws";
import {
  ALREADY_UNDER_WAY,
  cardChangedNote,
  missedRequestNote,
  wholeResult,
} from "../prompts/liveVoiceCall";
import { HeardTurns, MID_REQUEST_MS } from "./heardTurns";
import {
  parse,
  REFUSED_SETUP,
  type Socket,
  untilReady,
  upsampler,
  type VoiceEvents,
  type VoiceSession,
  type VoiceSetup,
  VoiceUnreachable,
} from "./voiceSession";

/** How long the transcript stays quiet before a hand-off's words count as complete. */
const QUIET_MS = 400;
/** How long a hand-off waits for its words at most. */
const WORDS_MS = 1_500;

/**
 * The most bytes one append carries. OpenAI takes 500 tokens an append, and
 * no token is shorter than a byte, so this many always fit.
 */
const APPEND_BYTES = 500;

/**
 * How long a result waits for the voice to answer what the captain is saying.
 * One that lands first takes that answer's place: the voice tells the result
 * and never marks the new request. Past this it still waits for the captain
 * to finish, so a request is never cut in two.
 */
const ANSWER_MS = 4_000;
/** How long the voice is quiet before an answer that marked nothing is over. */
const ANSWERED_MS = 1_000;

/** How often silence goes out while the person's microphone sends nothing. */
const SILENCE_MS = 100;
/**
 * How long the microphone sends nothing before silence goes out in its place.
 * Sooner, and silence would land inside words that only arrive a little late.
 */
const MIC_GAP_MS = 500;
const SILENCE = Buffer.alloc((24_000 * 2 * SILENCE_MS) / 1_000).toString("base64");

/** GPT-Live sends audio without a pause; between its words every sample is zero. */
const silent = (pcm: Buffer) => pcm.every((byte) => byte === 0);

/**
 * Text in pieces of at most `limit` UTF-8 bytes that join back to it exactly,
 * cut after a sentence where one ends in the piece, else after a word.
 */
export function appendPieces(text: string, limit = APPEND_BYTES): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (Buffer.byteLength(rest) > limit) {
    let bytes = 0;
    let end = 0;
    let word = 0;
    let sentence = 0;
    for (const char of rest) {
      bytes += Buffer.byteLength(char);
      if (bytes > limit) break;
      end += char.length;
      if (!/\s/.test(char)) continue;
      word = end;
      if (/[.!?]\s+$/.test(rest.slice(Math.max(0, end - 3), end))) sentence = end;
    }
    const cut = sentence || word || end;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/**
 * GPT-Live, over OpenAI's Live protocol. It listens while it speaks and calls
 * no tool: it marks the moment it needs work done, and the call answers that
 * mark. What was asked is read from its transcript (`HeardTurns`), once the
 * words have settled, one mark at a time in the order they came. `socket` is
 * its connection, just opened with the key its owner put in the header.
 */
export async function openGptLiveVoice(input: {
  socket: Socket;
  model: string;
  setup: VoiceSetup;
  events: VoiceEvents;
}): Promise<VoiceSession> {
  const { socket, events } = input;
  const format = { type: "audio/pcm", rate: 24_000 };
  const { marking, typed } = input.setup;
  const message = { type: "message", role: "user", content: [{ type: "input_text", text: typed }] };
  await untilReady(
    socket,
    (message) =>
      message.type === "session.started"
        ? true
        : message.type === "error"
          ? new VoiceUnreachable(REFUSED_SETUP)
          : false,
    () =>
      socket.send(
        JSON.stringify({
          type: "session.start",
          session: {
            model: input.model,
            instructions: marking,
            ...(typed ? { input: [message] } : {}),
            audio: { format, output: { voice: "marin" } },
            delegation: { type: "client" },
          },
        }),
      ),
  );
  let closed = false;
  const send = (message: unknown) => {
    if (!closed && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  // Work the voice never marked, whose results it hears without a mark's id.
  const missed = new Set<string>();
  const append = (kind: "commentary" | "thinking", id: string | null, text: string) => {
    const mark = id && !missed.has(id) ? id : null;
    for (const content of appendPieces(text))
      send({ type: `session.${kind}.append`, delegation_id: mark, content });
  };
  const faster = upsampler();
  const heard = new HeardTurns();
  if (typed) heard.add("captain", typed, 0, 0);
  const marks: { id: string; offset: number; at: number }[] = [];
  let timer: NodeJS.Timeout | undefined;
  let lastWords = 0;
  let asked = false;
  let card: string | undefined;
  // The session's clock moves only with the audio it is sent: without any, it
  // reads no note and never speaks.
  let lastAudioIn = 0;
  const quiet = setInterval(() => {
    if (Date.now() - lastAudioIn >= MIC_GAP_MS)
      send({ type: "session.input_audio.append", audio: SILENCE });
  }, SILENCE_MS);

  const results: { id: string; result: string; speak: boolean; until: number }[] = [];
  let telling: NodeJS.Timeout | undefined;
  // Where the captain's words, the voice's and its marks end on the session's timeline.
  let captainEnd = 0;
  let voiceEnd = 0;
  let markedAt = 0;
  let lastVoice = 0;
  const tellResults = () => {
    clearTimeout(telling);
    for (let next = results[0]; next && !closed; next = results[0]) {
      const now = Date.now();
      const answered =
        markedAt >= captainEnd || (voiceEnd > captainEnd && now - lastVoice >= ANSWERED_MS);
      if (!answered && now < Math.max(next.until, lastWords + MID_REQUEST_MS)) {
        telling = setTimeout(tellResults, 100);
        return;
      }
      // GPT-Live sometimes neither answers nor marks words said over work under
      // way, and the result would then take their place for good.
      const request = answered ? undefined : heard.take(captainEnd);
      if (request) {
        const id = `missed-${missed.size + 1}`;
        missed.add(id);
        append("thinking", null, missedRequestNote(request));
        events.work({ id, request });
      }
      results.shift();
      if (next.speak) append("commentary", next.id, wholeResult(next.result));
      else append("thinking", next.id, next.result);
    }
  };

  const answerMarks = () => {
    clearTimeout(timer);
    timer = undefined;
    for (let mark = marks[0]; mark && !closed; mark = marks[0]) {
      const now = Date.now();
      const longest = mark.at + WORDS_MS;
      const due = heard.waiting(mark.offset)
        ? Math.min(longest, Math.max(mark.at, lastWords) + QUIET_MS)
        : longest;
      if (now < due) {
        timer = setTimeout(answerMarks, due - now);
        return;
      }
      marks.shift();
      const request = heard.take(mark.offset);
      if (request || !asked) {
        asked = true;
        events.work({ id: mark.id, request: request ?? "" });
      }
      // A mark with no new words is the same request marked again: the voice
      // is told so and speaks the one result once.
      else append("thinking", mark.id, ALREADY_UNDER_WAY);
    }
  };
  const words = (message: Record<string, unknown>, who: "captain" | "voice") => {
    if (typeof message.delta !== "string" || !message.delta) return;
    const start = typeof message.start_ms === "number" ? message.start_ms : heard.end;
    const end = typeof message.end_ms === "number" ? message.end_ms : start;
    heard.add(who, message.delta, start, end);
    if (who === "captain") {
      lastWords = Date.now();
      captainEnd = Math.max(captainEnd, end);
      events.heard(message.delta);
      answerMarks();
    } else {
      lastVoice = Date.now();
      voiceEnd = Math.max(voiceEnd, end);
      events.said(message.delta);
    }
  };
  const end = (how: "provider-closed" | "failed", detail?: string) => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    clearTimeout(telling);
    clearInterval(quiet);
    events.closed(how, detail);
  };

  socket.on("message", (data) => {
    const message = parse(data);
    if (!message || closed) return;
    switch (message.type) {
      case "session.output_audio.delta": {
        if (typeof message.delta !== "string") break;
        const pcm = Buffer.from(message.delta, "base64");
        if (!silent(pcm)) events.audio(pcm);
        break;
      }
      case "session.input_transcript.delta":
        words(message, "captain");
        break;
      case "session.output_transcript.delta":
        words(message, "voice");
        break;
      case "session.delegation.created": {
        const id = (message.delegation as { id?: unknown } | undefined)?.id;
        if (typeof id !== "string") break;
        const offset = typeof message.offset_ms === "number" ? message.offset_ms : heard.end;
        markedAt = Math.max(markedAt, offset);
        marks.push({ id, offset, at: Date.now() });
        answerMarks();
        break;
      }
      case "session.closed":
        end("provider-closed");
        break;
    }
  });
  socket.on("close", () => end("provider-closed"));
  socket.on("error", (error: Error) => end("failed", error.message));

  return {
    sendAudio(pcm) {
      lastAudioIn = Date.now();
      const audio = faster(pcm);
      if (audio.length > 0)
        send({ type: "session.input_audio.append", audio: audio.toString("base64") });
    },
    setCard(note) {
      // Every call starts with no card, and a note saying so talks over the
      // words the session opened with.
      if (note === card) return;
      card = note;
      append("thinking", null, cardChangedNote(note));
    },
    sendResult(id, result, speak) {
      results.push({ id, result, speak, until: Date.now() + ANSWER_MS });
      tellResults();
    },
    close() {
      if (closed) return;
      send({ type: "session.close" });
      closed = true;
      clearTimeout(timer);
      clearTimeout(telling);
      clearInterval(quiet);
      try {
        socket.close(1000, "done");
      } catch {
        // already gone
      }
    },
  };
}
