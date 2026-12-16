import { once } from "node:events";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  OPENAI_CONNECTION_KEY,
  seedOpenAiConnection,
} from "../../../tests/helpers/openAiConnection";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { VoiceStandIn } from "../call/voiceStandIn";
import { CustomApiAccountOwner } from "./customApiAccounts";

/**
 * docs/live-voice.md, "OpenAI", from the approved plan: a connection to
 * OpenAI with a key reaches OpenAI's live voices, its key goes to OpenAI's
 * own address alone, and nothing is sent once the person pauses or
 * disconnects it.
 */

let standIn: VoiceStandIn;
let owner: CustomApiAccountOwner;
let accountsDir: string;

beforeEach(async () => {
  standIn = new VoiceStandIn();
  await standIn.start();
  owner = new CustomApiAccountOwner(undefined, undefined, standIn.openAi);
  accountsDir = join(scratchDir("openai-voices-"), "accounts");
});
afterEach(async () => {
  owner.close("openai");
  await standIn.stop();
});

const voice = { protocol: "realtime", model: "gpt-realtime-2.1" } as const;

it("opens a voice with the connection's own key, and Disconnect ends it", async () => {
  owner.attach(seedOpenAiConnection(accountsDir, "openai"), true);
  const socket = await owner.openAiVoiceSocket("openai", voice);
  await once(socket, "open");
  expect(standIn.urls).toEqual(["/v1/realtime?model=gpt-realtime-2.1"]);
  expect(standIn.headers[0]?.authorization).toBe(`Bearer ${OPENAI_CONNECTION_KEY}`);

  const closed = once(socket, "close");
  owner.close("openai");
  await closed;
  await expect(owner.openAiVoiceSocket("openai", voice)).rejects.toThrow();
  expect(standIn.urls).toHaveLength(1);
});

it.each([
  ["paused", "https://api.openai.com/v1", false],
  ["another server's", "https://gateway.example.com/v1", true],
  ["another server's whose name starts the same", "https://api.openai.com.example.com/v1", true],
])("sends no key through a connection that is %s", async (_which, baseUrl, enabled) => {
  owner.attach(seedOpenAiConnection(accountsDir, "openai", baseUrl), enabled);
  expect(owner.openAiVoices("openai")).toBe(false);
  await expect(owner.openAiVoiceSocket("openai", voice)).rejects.toThrow();
  expect(standIn.urls).toEqual([]);
});

it("sends no key where OpenAI's name points into the person's own network", async () => {
  const misled = new CustomApiAccountOwner(async () => ["192.168.1.20"]);
  misled.attach(seedOpenAiConnection(accountsDir, "openai"), true);
  await expect(misled.openAiVoiceSocket("openai", voice)).rejects.toMatchObject({
    category: "destination",
  });
  misled.close("openai");
});
