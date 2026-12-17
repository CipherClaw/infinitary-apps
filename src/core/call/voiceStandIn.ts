import type { AddressInfo } from "node:net";
import { type WebSocket, WebSocketServer } from "ws";

/**
 * A stand-in for the providers' realtime addresses (docs/live-voice.md,
 * "Stand-ins"), for tests and journeys: xAI's, OpenAI's realtime and Live
 * ones, and OpenRouter's. It accepts the session, answers typed words by
 * speaking and asking for work with them, and speaks each work result. It
 * plays no model: every answer is fixed, so it proves the app's side of the
 * protocol, never a real voice's instruction-following.
 */

/** The stand-in's fixed speech: a short tone, as 24 kHz 16-bit PCM. */
const SPEECH = Buffer.alloc(4_800, 1).toString("base64");
const SILENCE = Buffer.alloc(4_800).toString("base64");

export type StandInMessage = Record<string, unknown> & { type: string };

export class VoiceStandIn {
  readonly received: StandInMessage[] = [];
  readonly headers: Record<string, string | string[] | undefined>[] = [];
  readonly urls: string[] = [];
  private server: WebSocketServer | undefined;
  private port = 0;
  private socket: WebSocket | undefined;
  private calls = 0;
  /** Whether the newest session speaks OpenAI's Live protocol, and how far its timeline is. */
  private live = false;
  /** A Live session opened with typed words it has not answered yet. */
  private typed = false;
  /** What a Live session says with the next audio it is sent. */
  private readonly unsaid: string[] = [];
  private at = 0;
  /** Sessions the app closed or lost. */
  closes = 0;
  /** Refuse the next session with this HTTP status, as xAI does a bad sign-in. */
  refuseWith: number | undefined;
  /** Closes each session at its setup with this code instead of accepting it, as xAI does at a quota limit. */
  closeAtSetup: number | undefined;
  /** Answers typed words by speaking alone, never calling work, as a voice model without tool calls does. */
  speaksWithoutWork = false;
  /** How many more Live sessions let their opening words pass in silence, as GPT-Live sometimes does. */
  silentOpenings = 0;
  /** Reports each reply's tokens; Grok reports every one as zero. */
  countsTokens = true;

  async start(): Promise<string> {
    const server = new WebSocketServer({
      port: 0,
      host: "127.0.0.1",
      verifyClient: (_info, done) => {
        if (this.refuseWith) done(false, this.refuseWith);
        else done(true);
      },
    });
    this.server = server;
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    server.on("connection", (socket, request) => {
      this.socket = socket;
      this.headers.push(request.headers);
      this.urls.push(request.url ?? "");
      socket.on("message", (data) => this.heard(socket, data.toString()));
      socket.on("close", () => {
        this.closes += 1;
      });
    });
    this.port = (server.address() as AddressInfo).port;
    return `ws://127.0.0.1:${this.port}/v1/realtime`;
  }

  /** The address OpenAI's voices stand under, as `ws://…/v1`. */
  get openAi(): string {
    return `ws://127.0.0.1:${this.port}/v1`;
  }

  /** The newest session's instructions, as its last `session.update` set them. */
  instructions(): string | undefined {
    const update = this.received.filter((message) => message.type === "session.update").at(-1);
    return (update?.session as { instructions?: string } | undefined)?.instructions;
  }

  /** The captain asked for something aloud: the voice asks for work with these words. */
  askForWork(request: string): string {
    const callId = `call-${++this.calls}`;
    this.speak(
      this.live
        ? [this.transcript("input", request), this.mark(callId)]
        : [
            { type: "response.created" },
            {
              type: "response.function_call_arguments.done",
              call_id: callId,
              arguments: JSON.stringify({ request }),
            },
            this.done(120, 8),
          ],
    );
    return callId;
  }

  /** The captain says something on a Live call, which the voice has not answered yet. */
  captainSays(words: string): void {
    this.speak([this.transcript("input", words)]);
  }

  /** A Live voice marks that it needs work, with nothing new said. */
  markAgain(): string {
    const callId = `call-${++this.calls}`;
    this.speak([this.mark(callId)]);
    return callId;
  }

  /** The provider wrote out what the captain said. */
  hears(words: string): void {
    this.speak([
      { type: "conversation.item.input_audio_transcription.completed", transcript: words },
    ]);
  }

  /** The voice speaks these words, as audio with its transcript. */
  say(words: string): void {
    if (this.live) {
      this.unsaid.push(words);
      return;
    }
    this.speak([
      { type: "response.created" },
      { type: "response.output_audio.delta", delta: SPEECH },
      { type: "response.output_audio_transcript.delta", delta: words },
      this.done(30, 10),
    ]);
  }

  /** The captain started talking over the voice. */
  talkOver(): void {
    this.speak([{ type: "input_audio_buffer.speech_started" }]);
  }

  /** Closes the session from the provider's side. */
  hangUp(): void {
    this.socket?.close(1000, "done");
  }

  async stop(): Promise<void> {
    for (const client of this.server?.clients ?? []) client.terminate();
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }

  /** A piece of the Live transcript, a second after the one before it. */
  private transcript(side: "input" | "output", delta: string): StandInMessage {
    this.at += 1_500;
    const [start_ms, end_ms] = [this.at - 500, this.at];
    return { type: `session.${side}_transcript.delta`, delta, start_ms, end_ms };
  }

  /** A Live session says only that it needs work, at a moment on the timeline. */
  private mark(id: string): StandInMessage {
    return { type: "session.delegation.created", delegation: { id }, offset_ms: this.at };
  }

  /** A Live session moves only with the audio it is sent: it answers with as much, silent unless it speaks. */
  private tick(): void {
    this.speak([{ type: "session.output_audio.delta", delta: SILENCE }]);
    const { typed } = this;
    this.typed = false;
    // i18n-exempt: a stand-in's fixed words
    if (typed) this.say("On it.");
    for (const words of this.unsaid.splice(0))
      this.speak([
        { type: "session.output_audio.delta", delta: SPEECH },
        this.transcript("output", words),
      ]);
    if (typed && !this.speaksWithoutWork) this.speak([this.mark(`call-${++this.calls}`)]);
  }

  private done(input: number, output: number): StandInMessage {
    const usage = this.countsTokens
      ? { input_tokens: input, output_tokens: output }
      : { input_tokens: 0, output_tokens: 0 };
    return { type: "response.done", response: { usage } };
  }

  private speak(messages: StandInMessage[]): void {
    for (const message of messages) this.socket?.send(JSON.stringify(message));
  }

  private heard(socket: WebSocket, text: string): void {
    const message = JSON.parse(text) as StandInMessage;
    this.received.push(message);
    this.live = message.type.startsWith("session.") && message.type !== "session.update";
    if (message.type === "session.update" || message.type === "session.start") {
      if (this.closeAtSetup) {
        socket.close(this.closeAtSetup);
        return;
      }
      const { input } = message.session as { input?: unknown[] };
      this.unsaid.length = 0;
      this.typed = this.live && Boolean(input?.length) && this.silentOpenings === 0;
      if (this.live && !this.typed && this.silentOpenings > 0) this.silentOpenings -= 1;
      socket.send(JSON.stringify({ type: this.live ? "session.started" : "session.updated" }));
      return;
    }
    // The note after a result is the voice's to read, never to say.
    if (message.type === "session.commentary.append")
      this.say(String(message.content).replace(/ \[[^\]]*\]$/, ""));
    if (message.type === "session.input_audio.append") this.tick();
    if (message.type !== "response.create") return;
    const items = this.received.filter((item) => item.type === "conversation.item.create");
    const last = items.at(-1)?.item as
      | { type: string; content?: { text?: string }[]; output?: string }
      | undefined;
    if (last?.type === "message") {
      if (!this.speaksWithoutWork) this.askForWork(last.content?.[0]?.text ?? "");
      this.speak([
        { type: "response.created" },
        { type: "response.output_audio.delta", delta: SPEECH },
        this.done(40, 12),
      ]);
      return;
    }
    this.speak([
      { type: "response.created" },
      { type: "response.output_audio.delta", delta: SPEECH },
      { type: "response.output_audio_transcript.delta", delta: last?.output ?? "" },
      this.done(60, 20),
    ]);
  }
}
