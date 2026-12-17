/**
 * The call replay (docs/live-voice.md, "The call replay"): holds the thirty
 * spoken requests (`scripts/live-voice/calls.ts`) with real live voice models
 * and scores what each did. It runs the app's own list, test call, sessions
 * and call service; only the first mate's turn is written down in advance.
 *
 * It spends money at the provider, so it runs by hand with a key in the
 * environment and never in CI:
 *   OPENROUTER_API_KEY=… node scripts/live-voice-replay.ts --voice grok-openrouter --out <folder>
 *   OPENAI_API_KEY=… node scripts/live-voice-replay.ts --voice gpt-live,gpt-realtime --calls 1 --out <folder>
 *
 * `--test-call` holds the pick's test call alone. `--muted` mutes the caller
 * between requests, as Mute does. `--speech <folder>` keeps the spoken
 * requests between runs. `--url <ws://…>` sends every voice to a
 * stand-in instead. The folder gets one score, one transcript and one
 * protocol log for each voice, none of which holds a key.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Calls } from "../src/core/call/calls.ts";
import type { LiveVoiceModels, LiveVoiceModelsOptions } from "../src/core/call/liveVoiceModels.ts";
import type { Socket } from "../src/core/call/voiceSession.ts";
import type { OpenAiVoice } from "../src/core/pi/openAiVoiceSocket.ts";
import type { Card } from "../src/shared/cards.ts";
import type { FmEvent } from "../src/shared/events.ts";
import type { LiveVoicePick, LiveVoiceSettings } from "../src/shared/liveVoice.ts";
import { Microphone, Speaker, speech } from "./live-voice/audio.ts";
import { CALLS, CARDS, type SpokenCall, type SpokenRequest } from "./live-voice/calls.ts";
import { type RequestRecord, scoreReplay } from "./live-voice/score.ts";
import { openModuleRunner } from "./moduleRunner.ts";

const OPENROUTER_URL = "wss://openrouter.ai/api/alpha/realtime";

type Voice = {
  pick: LiveVoicePick;
  key: "OPENROUTER_API_KEY" | "OPENAI_API_KEY";
  /** Opens an OpenAI voice through OpenRouter, under OpenRouter's name for it. */
  relay?: string;
  /** What OpenRouter wants worded otherwise in the messages the app's adapter sends. */
  rewrite?: (message: string) => string;
};

const VOICES: Record<string, Voice> = {
  "grok-openrouter": {
    pick: { source: "openrouter", model: "x-ai/grok-voice" },
    key: "OPENROUTER_API_KEY",
  },
  "gpt-realtime": {
    pick: { source: "openai", model: "gpt-realtime-2.1" },
    key: "OPENAI_API_KEY",
  },
  "gpt-live": { pick: { source: "openai", model: "gpt-live-1.1" }, key: "OPENAI_API_KEY" },
  "gpt-realtime-openrouter": {
    pick: { source: "openai", model: "gpt-realtime-2.1" },
    key: "OPENROUTER_API_KEY",
    relay: "openai/gpt-realtime-2.1",
    // OpenRouter refuses any transcription of the person's speech.
    rewrite: (message) => message.replace(/,?"transcription":\{[^}]*\}/, ""),
  },
};

type Spoken = RequestRecord & { request: SpokenRequest };

/** How long the first mate's turn takes to answer, about what a quick one does. */
const TURN_MS = 2_500;
/** How long the voice stays quiet before its answer counts as finished. */
const QUIET_MS = 1_500;
/** The longest one request may take before the next is spoken. */
const REQUEST_MS = 25_000;
/** How long after a result the voice may take to say it. */
const RESULT_MS = 10_000;

const { values: args } = parseArgs({
  options: {
    voice: { type: "string" },
    out: { type: "string" },
    calls: { type: "string" },
    speech: { type: "string" },
    url: { type: "string" },
    "test-call": { type: "boolean" },
    muted: { type: "boolean" },
  },
});
const names = (args.voice ?? "").split(",").filter(Boolean);
const unknown = names.find((name) => !VOICES[name]);
if (!args.out || names.length === 0 || unknown) {
  console.error(
    `${unknown ? `No voice ${unknown}. ` : ""}Name --out <folder> and --voice from: ${Object.keys(VOICES).join(", ")}`,
  );
  process.exit(2);
}
const out = args.out;
const speechFolder = args.speech ?? join(out, "speech");
const calls = CALLS.slice(0, args.calls ? Number(args.calls) : undefined);

// Read once and dropped, so nothing this starts inherits a key.
const keys = {
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
};
delete process.env.OPENROUTER_API_KEY;
delete process.env.OPENAI_API_KEY;
const withoutKeys = (text: string) =>
  Object.values(keys).reduce<string>(
    (clean, key) => (key ? clean.replaceAll(key, "<key>") : clean),
    text,
  );

const runner = await openModuleRunner();
const { LiveVoiceModels: Models } = await runner.import<{
  LiveVoiceModels: typeof LiveVoiceModels;
}>("/src/core/call/liveVoiceModels.ts");
const { Calls: CallService } = await runner.import<{ Calls: typeof Calls }>(
  "/src/core/call/calls.ts",
);
const { openSocket } = await runner.import<typeof import("../src/core/call/voiceSession.ts")>(
  "/src/core/call/voiceSession.ts",
);
const { openOpenAiVoiceSocket } = await runner.import<
  typeof import("../src/core/pi/openAiVoiceSocket.ts")
>("/src/core/pi/openAiVoiceSocket.ts");

const { MUTE_TAIL_MS } = await runner.import<
  typeof import("../src/renderer/src/call/callAudio.ts")
>("/src/renderer/src/call/callAudio.ts");

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The loudest sample of a piece of 16-bit speech. */
function peak(audio: string): number {
  const pcm = Buffer.from(audio, "base64");
  let loudest = 0;
  for (let at = 0; at + 1 < pcm.length; at += 2)
    loudest = Math.max(loudest, Math.abs(pcm.readInt16LE(at)));
  return loudest;
}

/** Every protocol message with its audio left out, for reading what a provider really sent. */
class ProtocolLog {
  readonly lines: string[] = [];
  private readonly startedAt = Date.now();

  note(way: "sent" | "got" | "end", text: string): void {
    const type = /"type":\s*"([^"]+)"/.exec(text)?.[1] ?? "";
    if (way === "sent" && /audio\.append|audio_buffer\.append/.test(type)) return;
    const short = text.replace(
      /"(audio|delta)":\s*"([A-Za-z0-9+/=]{120,})"/g,
      (_all, field: string, audio: string) => `"${field}":"<audio, peak ${peak(audio)}>"`,
    );
    this.lines.push(
      withoutKeys(
        `${((Date.now() - this.startedAt) / 1_000).toFixed(2)} ${way} ${short.slice(0, 1_500)}`,
      ),
    );
  }

  watch<S extends Socket>(socket: S, rewrite: (message: string) => string = (same) => same): S {
    const send = socket.send.bind(socket) as (data: string) => void;
    socket.send = ((data: string) => {
      const message = rewrite(data);
      this.note("sent", message);
      send(message);
    }) as S["send"];
    socket.on("message", (data: Buffer) => this.note("got", data.toString("utf8")));
    // ws leaves ending the attempt to whoever reads a refusal.
    socket.once("unexpected-response", (_request: unknown, answer: IncomingMessage) => {
      let body = "";
      answer.on("data", (piece: Buffer) => {
        body += piece.toString("utf8");
      });
      answer.on("end", () => {
        this.note("end", `refused ${answer.statusCode} ${body}`);
        socket.close();
      });
    });
    socket.on("close", (code: number, reason: Buffer) =>
      this.note("end", `closed ${code} ${reason?.toString("utf8") ?? ""}`),
    );
    socket.on("error", (error: Error) => this.note("end", `failed ${error.message}`));
    return socket;
  }
}

function modelsFor(voice: Voice, log: ProtocolLog, usage: unknown[]): LiveVoiceModels {
  const key = keys[voice.key] ?? (args.url ? "stand-in" : undefined);
  if (!key) throw new Error(`Set ${voice.key} first`);
  let settings: LiveVoiceSettings = { version: 1, pick: null, approvals: {} };
  let refusals: string[] = [];
  const account = { id: "replay", enabled: true, kind: "api_key" };
  const options: LiveVoiceModelsOptions = {
    settings: {
      getLiveVoice: () => settings,
      setLiveVoice: (next) => {
        settings = next;
      },
      getLiveVoiceRefusals: () => refusals,
      setLiveVoiceRefusals: (next) => {
        refusals = next;
      },
    },
    keys: { available: () => false } as LiveVoiceModelsOptions["keys"],
    grokAccounts: () => [],
    bindGrok: () => Promise.reject(new Error("no sign-in here")),
    bedrock: {
      accounts: () => [],
      place: async () => undefined,
      connect: () => () => Promise.reject(new Error("no account here")),
    },
    openAi: {
      accounts: () => (voice.pick.source === "openai" ? [account.id] : []),
      socket: async (_accountId: string, opened: OpenAiVoice) =>
        log.watch(
          voice.relay
            ? openSocket(
                `${args.url ?? OPENROUTER_URL}?model=${encodeURIComponent(voice.relay)}`,
                { Authorization: `Bearer ${key}` },
              )
            : await openOpenAiVoiceSocket({
                voice: opened,
                key,
                headers: [],
                ...(args.url ? { standIn: args.url } : {}),
              }),
          voice.rewrite,
        ),
    },
    openRouter: {
      accounts: () => (voice.pick.source === "openrouter" ? [account] : []),
      key: async () => key,
      ...(args.url ? { url: args.url } : {}),
    },
    geminiUrl: "http://127.0.0.1:9",
    openSocket: (url, headers) => log.watch(openSocket(url, headers)),
    recordUsage: (used) => usage.push(used.usage),
  };
  return new Models(options);
}

/**
 * The spoken request a start of work belongs to: the newest one fully spoken.
 * Words choose only beside a request that was spoken over, since the voice may
 * word a request from what "it" meant and so share no word with what was said.
 */
function meant(records: readonly Spoken[], words: string): Spoken | undefined {
  const spoken = records.filter((record) => record.spokenAt > 0);
  const newest = spoken.at(-1);
  const before = spoken.at(-2);
  if (!before?.request.overlap) return newest;
  const of = (text: string) => new Set(text.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  const said = of(words);
  const shared = (record: Spoken) =>
    [...of(record.say)].filter((word) => said.has(word)).length;
  return newest && shared(before) > shared(newest) ? before : newest;
}

async function holdCall(
  voices: LiveVoiceModels,
  script: SpokenCall,
  transcript: string[],
  usage: unknown[],
): Promise<RequestRecord[]> {
  const records: Spoken[] = [];
  const open = new Map<string, RequestRecord>();
  const listeners = new Set<(event: FmEvent) => void>();
  const speaker = new Speaker();
  const startedAt = Date.now();
  let lastVoiceAt = 0;
  let ended: string | undefined;
  /** The record whose result the voice was given last, until it speaks. */
  let toSay: RequestRecord | undefined;
  const line = (who: string, text: string) =>
    transcript.push(`${((Date.now() - startedAt) / 1_000).toFixed(1).padStart(6)}s ${who} ${text}`);
  let turn = 0;

  const service = new CallService({
    voices,
    offered: true,
    card: () => {
      const card = CARDS[script.card];
      return card
        ? ({
            id: script.card,
            title: card.title,
            body: card.body,
            actions: card.actions.map((label) => ({ id: label, label })),
          } as unknown as Card)
        : undefined;
    },
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    recordUsage: (used) => usage.push(used.usage),
    firstMate: {
      converse: async ({ text, onAsk }) => {
        const askId = `ask-${++turn}`;
        onAsk(askId);
        const record = meant(records, text);
        line("  starts work:", text);
        record?.started.push({ request: text, at: Date.now() });
        if (record) open.set(askId, record);
        await wait(TURN_MS);
        const reply = record?.request.reply ?? "Done.";
        line("  result:", reply);
        if (record) {
          record.resultAt ??= Date.now();
          toSay = record;
        }
        for (const listener of listeners)
          listener({ type: "firstmate_reply", askId, text: reply } as FmEvent);
        open.delete(askId);
      },
    },
  });

  const call = await service.start(
    { cardId: script.card },
    {
      onGone: () => {},
      hear: (live) => {
        if (live.kind === "audio") {
          const playsAt = speaker.add(Buffer.from(live.pcm, "base64"));
          const record = records.at(-1);
          if (record && record.spokenAt > 0) record.answeredAt ??= playsAt;
          if (toSay) {
            toSay.resultSpokenAt ??= playsAt;
            toSay = undefined;
          }
          lastVoiceAt = Date.now();
        } else if (live.kind === "cut") {
          speaker.cut();
          line("  cut off", "");
        } else if (live.kind === "words") {
          const record = records.at(-1);
          if (record && live.who === "captain") record.heard += `${live.text} `;
          else if (record && record.resultAt) record.saidAfter += live.text;
          else if (record) record.saidBefore += live.text;
          line(live.who === "captain" ? "  heard:" : "  voice:", live.text);
        } else if (live.kind === "state" && live.state === "ended") ended = live.ended;
      },
    },
  );
  if (!call.started) throw new Error(`the call did not start: ${call.reason}`);
  const microphone = new Microphone(
    (pcm) => service.audio(call.callId, pcm.toString("base64")),
    args.muted ? MUTE_TAIL_MS : undefined,
  );
  const finished = (record: RequestRecord) => {
    const now = Date.now();
    if (record.answeredAt === undefined || open.size > 0) return false;
    if (toSay) return now - (toSay.resultAt ?? now) > RESULT_MS;
    return now - Math.max(lastVoiceAt, speaker.playingUntil) > QUIET_MS;
  };
  try {
    await wait(800);
    for (const request of script.requests) {
      if (ended) break;
      const record: Spoken = {
        request,
        call: script.name,
        say: request.say,
        work: request.work,
        spokenAt: 0,
        started: [],
        heard: "",
        saidBefore: "",
        saidAfter: "",
      };
      records.push(record);
      line("SAYS", request.say);
      record.spokenAt = await microphone.say(speech(request.say, speechFolder));
      const until = Date.now() + REQUEST_MS;
      while (!ended && Date.now() < until && !finished(record)) {
        if (request.overlap && record.started.length > 0 && record.answeredAt) break;
        await wait(50);
      }
    }
    if (ended) line("ENDED", ended);
  } finally {
    microphone.stop();
    service.end(call.callId);
  }
  return records;
}

async function replay(name: string): Promise<void> {
  const voice = VOICES[name] as Voice;
  const log = new ProtocolLog();
  const usage: unknown[] = [];
  const transcript: string[] = [];
  const records: RequestRecord[] = [];
  const problems: string[] = [];
  const models = modelsFor(voice, log, usage);
  let testCall: unknown;
  try {
    const view = await models.set({ pick: voice.pick, approve: 1 });
    testCall = view.check;
    if (view.check?.outcome === "passed" && !args["test-call"])
      for (const script of calls) {
        transcript.push(`\n== ${script.name}`);
        try {
          records.push(...(await holdCall(models, script, transcript, usage)));
        } catch (error) {
          problems.push(`${script.name}: ${error instanceof Error ? error.message : "failed"}`);
        }
      }
  } catch (error) {
    problems.push(error instanceof Error ? error.message : "failed");
  }
  const score = { voice: name, testCall, problems, ...scoreReplay(records), usage, records };
  const write = (kind: string, text: string) =>
    writeFileSync(join(out, `${name}.${kind}`), withoutKeys(text));
  write("score.json", `${JSON.stringify(score, null, 2)}\n`);
  write("transcript.txt", `${transcript.join("\n")}\n`);
  write("protocol.log", `${log.lines.join("\n")}\n`);
  console.log(`${name}: test call ${JSON.stringify(testCall)}, ${records.length} requests held`);
}

mkdirSync(out, { recursive: true });
for (const call of calls) for (const request of call.requests) speech(request.say, speechFolder);
try {
  const ran = await Promise.allSettled(names.map(replay));
  for (const [index, result] of ran.entries())
    if (result.status === "rejected") {
      console.error(`${names[index]}: ${withoutKeys(String(result.reason))}`);
      process.exitCode = 1;
    }
} finally {
  await runner.close();
}
