import { WebSocket } from "ws";
import { cardChangedNote, cardInstructions } from "../prompts/liveVoiceCall";

/**
 * One live voice model's realtime session (docs/live-voice.md): it hears the
 * captain's speech, speaks, and asks for `work` for anything the app or the
 * crew must do, whether the model called a tool or its adapter built the
 * request from a mark. The realtime and Gemini adapters are here and GPT-Live's
 * and Nova Sonic's are beside it; the call service sees only this shape.
 */

/** What the session tells its call. */
export type VoiceEvents = {
  /** A piece of the voice's speech: 24 kHz 16-bit mono. */
  audio(pcm: Buffer): void;
  /** The captain talked over the voice: whatever still plays stops. */
  cut(): void;
  /** Words the provider heard the captain say. */
  heard(text: string): void;
  /** Words the voice said. */
  said(text: string): void;
  /** The voice asked for work: one request, in the captain's words. */
  work(call: { id: string; request: string }): void;
  /** What a response cost, as the provider reported it. */
  usage(usage: VoiceUsage): void;
  /** The provider ended the session, or it failed. */
  closed(how: "provider-closed" | "failed", detail?: string): void;
};

/** `reasoning` is thinking tokens, already included in `output`, as the usage record keeps them. */
export type VoiceUsage = { input?: number; output?: number; reasoning?: number };

export type VoiceSession = {
  /** A piece of the captain's speech: 16 kHz 16-bit mono. */
  sendAudio(pcm: Buffer): void;
  /** The card in front, or none; it replaces the one before and asks for no reply. */
  setCard(note: string | undefined): void;
  /** A work request's result; `speak` false adds it without a reply of its own. */
  sendResult(id: string, result: string, speak: boolean): void;
  /** Typed words in place of speech, which the test call sends. */
  /** Typed words, which the voice answers. GPT-Live takes none once it runs (`VoiceSetup.typed`). */
  sendText?(text: string): void;
  close(): void;
};

/** What a session opens with: the instructions and tool, or `marking` alone. */
export type VoiceSetup = {
  instructions: string;
  tool: { name: string; description: string; parameter: string };
  /** The instructions for a voice that calls no tool and marks when it needs work instead, as GPT-Live does. */
  marking: string;
  /**
   * Words typed before the session opened, which GPT-Live answers first.
   * Told of them while it runs, it speaks of doing the work and marks nothing.
   */
  typed?: string;
};

/** How long a provider may take to accept the session's setup. */
export const VOICE_SETUP_MS = 20_000;

export type Socket = Pick<WebSocket, "send" | "close" | "readyState" | "on" | "once" | "off">;

/** Opens a socket; tests stand in their own server's address, never a provider's. */
export type OpenSocket = (url: string, headers: Record<string, string>) => Socket;

export const openSocket: OpenSocket = (url, headers) => new WebSocket(url, { headers });

export function parse(data: unknown): Record<string, unknown> | undefined {
  try {
    const text = typeof data === "string" ? data : Buffer.from(data as Buffer).toString("utf8");
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Waits for the provider to accept the setup: `ready` says which message
 * means accepted. A close, an error or the time running out rejects with
 * words that carry no credential.
 */
export function untilReady(
  socket: Socket,
  ready: (message: Record<string, unknown>) => boolean | Error,
  onOpen: () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (error?: Error) => {
      clearTimeout(timer);
      socket.off("message", onMessage);
      socket.off("close", onClose);
      socket.off("error", onError);
      socket.off("open", onOpen);
      if (error) {
        // Closing a socket still connecting makes ws emit 'error' on a later
        // tick; without a listener that is an uncaught exception.
        socket.on("error", () => {});
        try {
          socket.close();
        } catch {
          // already gone
        }
        reject(error);
      } else resolve();
    };
    const onMessage = (data: unknown) => {
      const message = parse(data);
      if (!message) return;
      const verdict = ready(message);
      if (verdict instanceof Error) done(verdict);
      else if (verdict) done();
    };
    const onClose = (code: number) => done(new VoiceRefused(code));
    const onError = (error: Error & { message: string }) =>
      done(new VoiceUnreachable(error.message));
    const timer = setTimeout(() => done(new VoiceUnreachable("timeout")), VOICE_SETUP_MS);
    socket.on("message", onMessage);
    socket.once("close", onClose);
    socket.once("error", onError);
    socket.once("open", onOpen);
  });
}

/** The provider closed the socket during setup: its code says why. */
export class VoiceRefused extends Error {
  constructor(readonly code: number) {
    // i18n-exempt: never shown; the call reads the code alone
    super(`closed during setup: ${code}`);
  }
}

/** The provider answered the setup with an error. */
export const REFUSED_SETUP = "refused-setup";

/** The provider could not be reached, or did not answer in time. */
export class VoiceUnreachable extends Error {}

/**
 * What differs between the providers that speak the realtime protocol: the
 * speech rate they take and the session fields they accept. `later` is the
 * update a changed card sends, as fields beside the new instructions.
 */
export type RealtimeDialect = {
  inputRate: typeof VOICE_INPUT_RATE | 24_000;
  first(tool: Record<string, unknown>): Record<string, unknown>;
  later(tool: Record<string, unknown>): Record<string, unknown>;
};

/** The rate the window captures speech at, 16-bit mono. */
export const VOICE_INPUT_RATE = 16_000;

const grokSession = (tool: Record<string, unknown>) => ({
  voice: "eve",
  turn_detection: { type: "server_vad" },
  audio: {
    input: { format: { type: "audio/pcm", rate: VOICE_INPUT_RATE } },
    output: { format: { type: "audio/pcm", rate: 24_000 } },
  },
  tools: [tool],
});

/** Grok Voice, at xAI and through OpenRouter. */
export const GROK_REALTIME: RealtimeDialect = {
  inputRate: VOICE_INPUT_RATE,
  first: grokSession,
  later: grokSession,
};

/**
 * GPT-Realtime. OpenAI takes speech at 24 kHz alone, refuses the field names
 * Grok takes, and keeps every field an update leaves out.
 */
export const OPENAI_REALTIME: RealtimeDialect = {
  inputRate: 24_000,
  first: (tool) => ({
    type: "realtime",
    output_modalities: ["audio"],
    audio: {
      input: {
        format: { type: "audio/pcm", rate: 24_000 },
        turn_detection: { type: "server_vad" },
        transcription: { model: "gpt-realtime-whisper" },
      },
      output: { format: { type: "audio/pcm", rate: 24_000 }, voice: "marin" },
    },
    tools: [tool],
  }),
  later: () => ({ type: "realtime" }),
};

/**
 * Speech from 16 to 24 kHz, piece by piece: two new samples for each three
 * places, read on a straight line between the old ones, so the pieces join
 * as one unbroken stream whatever their sizes.
 */
export function upsampler(): (pcm: Buffer) => Buffer {
  let held: number[] = [];
  /** The next new sample's place after the first held one, in thirds of an old sample. */
  let at = 0;
  return (pcm) => {
    const samples = held;
    for (let i = 0; i + 1 < pcm.length; i += 2) samples.push(pcm.readInt16LE(i));
    const made: number[] = [];
    while (Math.floor(at / 3) + 1 < samples.length) {
      const i = Math.floor(at / 3);
      const part = at % 3;
      made.push(Math.round(((samples[i] ?? 0) * (3 - part) + (samples[i + 1] ?? 0) * part) / 3));
      at += 2;
    }
    const done = Math.min(Math.floor(at / 3), Math.max(0, samples.length - 1));
    held = samples.slice(done);
    at -= done * 3;
    const out = Buffer.alloc(made.length * 2);
    for (const [i, value] of made.entries()) out.writeInt16LE(value, i * 2);
    return out;
  };
}

/**
 * A voice that speaks the realtime protocol: Grok Voice at xAI or through
 * OpenRouter, and GPT-Realtime. `socket` is its connection, just opened with
 * the sign-in or key that its owner put in the Authorization header.
 */
export async function openRealtimeVoice(input: {
  socket: Socket;
  dialect: RealtimeDialect;
  setup: VoiceSetup;
  events: VoiceEvents;
}): Promise<VoiceSession> {
  const { socket, dialect } = input;
  const tool = {
    type: "function",
    name: input.setup.tool.name,
    description: input.setup.tool.description,
    parameters: {
      type: "object",
      properties: { request: { type: "string", description: input.setup.tool.parameter } },
      required: ["request"],
    },
  };
  const update = (fields: Record<string, unknown>, instructions: string) => ({
    type: "session.update",
    session: { ...fields, instructions },
  });
  const faster = dialect.inputRate === VOICE_INPUT_RATE ? undefined : upsampler();
  await untilReady(
    socket,
    (message) =>
      message.type === "session.updated"
        ? true
        : message.type === "error"
          ? new VoiceUnreachable(REFUSED_SETUP)
          : false,
    () => socket.send(JSON.stringify(update(dialect.first(tool), input.setup.instructions))),
  );
  let responding = false;
  let lastAudio = 0;
  let wantResponse = false;
  const queued: string[] = [];
  let closed = false;
  const send = (message: unknown) => {
    if (!closed && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  socket.on("message", (data) => {
    const message = parse(data);
    if (!message) return;
    switch (message.type) {
      case "response.created":
        responding = true;
        break;
      case "response.output_audio.delta":
      case "response.audio.delta":
        if (typeof message.delta === "string") {
          lastAudio = Date.now();
          input.events.audio(Buffer.from(message.delta, "base64"));
        }
        break;
      case "response.output_audio_transcript.delta":
        if (typeof message.delta === "string" && message.delta) input.events.said(message.delta);
        break;
      case "conversation.item.input_audio_transcription.completed":
        if (typeof message.transcript === "string" && message.transcript)
          input.events.heard(message.transcript);
        break;
      case "input_audio_buffer.speech_started":
        // The provider cuts its own response; what the window still plays is cut here.
        if (responding || Date.now() - lastAudio < 15_000) input.events.cut();
        break;
      case "response.function_call_arguments.done": {
        const args = parse(typeof message.arguments === "string" ? message.arguments : "{}");
        const request = typeof args?.request === "string" ? args.request : "";
        if (typeof message.call_id === "string")
          input.events.work({ id: message.call_id, request });
        break;
      }
      case "error": {
        // A reply the provider began on its own crossed the one asked for here:
        // what the ask was for is said once that reply ends.
        const error = message.error as { code?: unknown } | undefined;
        if (error?.code === "conversation_already_has_active_response") wantResponse = true;
        break;
      }
      case "response.done": {
        responding = false;
        const response = message.response as Record<string, unknown> | undefined;
        const usage = response?.usage as Record<string, unknown> | undefined;
        const tokens = { input: count(usage?.input_tokens), output: count(usage?.output_tokens) };
        // Grok bills a call by its audio and reports every reply as zero tokens.
        if (tokens.input || tokens.output)
          input.events.usage({
            ...(tokens.input !== undefined ? { input: tokens.input } : {}),
            ...(tokens.output !== undefined ? { output: tokens.output } : {}),
          });
        // Results that came while the voice spoke go in now, then one reply for them.
        for (const item of queued.splice(0)) send(JSON.parse(item));
        if (wantResponse) {
          wantResponse = false;
          send({ type: "response.create" });
        }
        break;
      }
    }
  });
  socket.on("close", () => {
    if (closed) return;
    closed = true;
    input.events.closed("provider-closed");
  });
  socket.on("error", (error: Error) => {
    if (closed) return;
    closed = true;
    input.events.closed("failed", error.message);
  });
  return {
    sendAudio(pcm) {
      const heard = faster ? faster(pcm) : pcm;
      if (heard.length > 0)
        send({ type: "input_audio_buffer.append", audio: heard.toString("base64") });
    },
    setCard(note) {
      // Grok reads no conversation item as context, so the card rides the instructions.
      send(update(dialect.later(tool), cardInstructions(input.setup.instructions, note)));
    },
    sendResult(id, result, speak) {
      const item = {
        type: "conversation.item.create",
        item: { type: "function_call_output", call_id: id, output: result },
      };
      if (responding) queued.push(JSON.stringify(item));
      else send(item);
      if (!speak) return;
      if (responding) wantResponse = true;
      else send({ type: "response.create" });
    },
    sendText(text) {
      send({
        type: "conversation.item.create",
        item: { type: "message", role: "user", content: [{ type: "input_text", text }] },
      });
      send({ type: "response.create" });
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        socket.close(1000, "done");
      } catch {
        // already gone
      }
    },
  };
}

/**
 * Gemini Live, over Google's bidirectional protocol, opened with a
 * one-session token minted from the person's key inside Secrets, so the key
 * never reaches the session or its address.
 */
export async function openGeminiVoice(input: {
  url: string;
  model: string;
  token: string;
  setup: VoiceSetup;
  events: VoiceEvents;
  open?: OpenSocket;
}): Promise<VoiceSession> {
  const socket = (input.open ?? openSocket)(
    `${input.url}?access_token=${encodeURIComponent(input.token)}`,
    {},
  );
  await untilReady(
    socket,
    (message) =>
      message.setupComplete !== undefined
        ? true
        : message.error !== undefined
          ? new VoiceUnreachable(REFUSED_SETUP)
          : false,
    () =>
      socket.send(
        JSON.stringify({
          setup: {
            model: `models/${input.model}`,
            generationConfig: { responseModalities: ["AUDIO"] },
            systemInstruction: { parts: [{ text: input.setup.instructions }] },
            tools: [
              {
                functionDeclarations: [
                  {
                    name: input.setup.tool.name,
                    description: input.setup.tool.description,
                    parameters: {
                      type: "OBJECT",
                      properties: {
                        request: { type: "STRING", description: input.setup.tool.parameter },
                      },
                      required: ["request"],
                    },
                    behavior: "NON_BLOCKING",
                  },
                ],
              },
            ],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        }),
      ),
  );
  let closed = false;
  const send = (message: unknown) => {
    if (!closed && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  socket.on("message", (data) => {
    const message = parse(data);
    if (!message) return;
    const content = message.serverContent as Record<string, unknown> | undefined;
    if (content) {
      const turn = content.modelTurn as { parts?: unknown[] } | undefined;
      for (const part of turn?.parts ?? []) {
        const inline = (part as { inlineData?: { data?: unknown; mimeType?: unknown } }).inlineData;
        if (
          typeof inline?.data === "string" &&
          String(inline.mimeType ?? "").startsWith("audio/pcm")
        )
          input.events.audio(Buffer.from(inline.data, "base64"));
      }
      const heard = (content.inputTranscription as { text?: unknown } | undefined)?.text;
      if (typeof heard === "string" && heard) input.events.heard(heard);
      const said = (content.outputTranscription as { text?: unknown } | undefined)?.text;
      if (typeof said === "string" && said) input.events.said(said);
      if (content.interrupted) input.events.cut();
    }
    const calls = (message.toolCall as { functionCalls?: unknown[] } | undefined)?.functionCalls;
    for (const call of calls ?? []) {
      const typed = call as { id?: unknown; args?: { request?: unknown } };
      if (typeof typed.id === "string")
        input.events.work({
          id: typed.id,
          request: typeof typed.args?.request === "string" ? typed.args.request : "",
        });
    }
    const usage = message.usageMetadata as Record<string, unknown> | undefined;
    if (usage) {
      const prompt = count(usage.promptTokenCount);
      const response = count(usage.responseTokenCount);
      // Gemini bills thinking as output but reports it apart from the response.
      const thoughts = count(usage.thoughtsTokenCount);
      const output =
        response === undefined && thoughts === undefined
          ? undefined
          : (response ?? 0) + (thoughts ?? 0);
      input.events.usage({
        ...(prompt !== undefined ? { input: prompt } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(thoughts !== undefined ? { reasoning: thoughts } : {}),
      });
    }
  });
  socket.on("close", () => {
    if (closed) return;
    closed = true;
    input.events.closed("provider-closed");
  });
  socket.on("error", (error: Error) => {
    if (closed) return;
    closed = true;
    input.events.closed("failed", error.message);
  });
  return {
    sendAudio(pcm) {
      send({
        realtimeInput: {
          audio: { data: pcm.toString("base64"), mimeType: "audio/pcm;rate=16000" },
        },
      });
    },
    setCard(note) {
      // A note in the conversation with no turn of its own: Gemini reads it and does not answer.
      send({
        clientContent: {
          turns: [
            {
              role: "user",
              parts: [
                {
                  text: cardChangedNote(note),
                },
              ],
            },
          ],
          turnComplete: false,
        },
      });
    },
    sendResult(id, result, speak) {
      send({
        toolResponse: {
          functionResponses: [
            {
              id,
              name: input.setup.tool.name,
              response: { result, scheduling: speak ? "WHEN_IDLE" : "SILENT" },
            },
          ],
        },
      });
    },
    sendText(text) {
      send({ clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: true } });
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        socket.close(1000, "done");
      } catch {
        // already gone
      }
    },
  };
}
