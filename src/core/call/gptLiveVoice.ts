import { WebSocket } from "ws";
import { ALREADY_UNDER_WAY, cardChangedNote, typedWordsNote } from "../prompts/liveVoiceCall";
import { HeardTurns } from "./heardTurns";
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
            instructions: input.setup.marking,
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
  const append = (kind: "commentary" | "thinking", id: string | null, text: string) => {
    for (const content of appendPieces(text))
      send({ type: `session.${kind}.append`, delegation_id: id, content });
  };
  const faster = upsampler();
  const heard = new HeardTurns();
  const marks: { id: string; offset: number; at: number }[] = [];
  let timer: NodeJS.Timeout | undefined;
  let lastWords = 0;
  let asked = false;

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
      events.heard(message.delta);
      answerMarks();
    } else events.said(message.delta);
  };
  const end = (how: "provider-closed" | "failed", detail?: string) => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    events.closed(how, detail);
  };

  socket.on("message", (data) => {
    const message = parse(data);
    if (!message || closed) return;
    switch (message.type) {
      case "session.output_audio.delta":
        if (typeof message.delta === "string") events.audio(Buffer.from(message.delta, "base64"));
        break;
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
      const audio = faster(pcm);
      if (audio.length > 0)
        send({ type: "session.input_audio.append", audio: audio.toString("base64") });
    },
    setCard(note) {
      append("thinking", null, cardChangedNote(note));
    },
    sendResult(id, result, speak) {
      append(speak ? "commentary" : "thinking", id, result);
    },
    sendText(text) {
      heard.add("captain", text, heard.end, heard.end);
      append("thinking", null, typedWordsNote(text));
    },
    close() {
      if (closed) return;
      send({ type: "session.close" });
      closed = true;
      clearTimeout(timer);
      try {
        socket.close(1000, "done");
      } catch {
        // already gone
      }
    },
  };
}
