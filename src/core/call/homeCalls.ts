import { OPENROUTER_PROVIDER_ID } from "@shared/budgetProviders";
import type { Card } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import { LIVE_VOICE_GROK_PROVIDER } from "@shared/liveVoice";
import { BEDROCK_PROVIDER_ID } from "@shared/providers";
import type { IntegrationKeys } from "../integrations/secrets";
import type { AccountVault } from "../pi/accountVault";
import { bedrockVoicePlace, connectNova } from "../pi/bedrockVoice";
import type { ModelRuntime } from "../pi/types";
import type { SessionBinding } from "../session/session";
import type { SettingsStore } from "../storage/settingsStore";
import { type CallFirstMate, Calls, type CallsOptions } from "./calls";
import { callsOffered } from "./gate";
import { GEMINI_API_URL, liveVoiceKeys } from "./liveVoiceKeys";
import { LiveVoiceModels, type LiveVoiceModelsOptions } from "./liveVoiceModels";

/**
 * The live voice models list and calls, built at the home (docs/live-voice.md).
 * The Gemini key is a Secrets entry of its own; a Grok call uses the Grok
 * subscription sign-in's own runtime, as Grok pictures do; an OpenAI
 * connection opens its own voices, so its key stays with its owner.
 */
export function openHomeCalls(input: {
  build: { packaged: boolean; version: string };
  settings: SettingsStore;
  keys: IntegrationKeys;
  vault: Pick<AccountVault, "list" | "connectedSync" | "openAiVoiceAccounts" | "openAiVoiceSocket">;
  bindAccount(accountId: string, providerId: string): Promise<SessionBinding>;
  firstMate: () => CallFirstMate;
  card(cardId: string): Card | undefined;
  onEvent(listener: (event: FmEvent) => void): () => void;
  recordUsage: LiveVoiceModelsOptions["recordUsage"] & CallsOptions["recordUsage"];
  /** Stand-in addresses, honored only in development and journeys (`standIns.ts`). */
  grokUrl?: string;
  geminiUrl?: string;
  openRouterUrl?: string;
  bedrockUrl?: string;
}): { liveVoice: LiveVoiceModels; calls: Calls } {
  const geminiUrl = input.geminiUrl ?? GEMINI_API_URL;
  const keys = liveVoiceKeys({ secrets: input.keys, settings: input.settings, url: geminiUrl });
  const accounts = (providerId: string) =>
    input.vault.list(providerId).map((account) => ({
      id: account.id,
      enabled: account.enabled,
      kind: account.kind,
      connected: input.vault.connectedSync(account.id) !== false,
    }));
  const runtime = async (accountId: string, providerId: string): Promise<ModelRuntime> => {
    const binding = await input.bindAccount(accountId, providerId);
    // i18n-exempt: never shown; the call reads it as an unreachable sign-in
    if (binding.backend !== "pi") throw new Error("401 not a sign-in of this provider");
    return binding.runtime;
  };
  const liveVoice = new LiveVoiceModels({
    settings: input.settings,
    keys,
    grokAccounts: () => accounts(LIVE_VOICE_GROK_PROVIDER),
    bindGrok: (accountId) => runtime(accountId, LIVE_VOICE_GROK_PROVIDER),
    bedrock: {
      accounts: () => accounts(BEDROCK_PROVIDER_ID),
      place: async (accountId) =>
        bedrockVoicePlace(
          (await (await runtime(accountId, BEDROCK_PROVIDER_ID)).getAuth(BEDROCK_PROVIDER_ID))?.env,
        ),
      connect: (place, model) => connectNova(place, model, input.bedrockUrl),
    },
    openAi: {
      accounts: () => input.vault.openAiVoiceAccounts(),
      socket: (accountId, voice) => input.vault.openAiVoiceSocket(accountId, voice),
    },
    openRouter: {
      accounts: () => accounts(OPENROUTER_PROVIDER_ID),
      key: async (accountId) =>
        (await (await runtime(accountId, OPENROUTER_PROVIDER_ID)).getAuth(OPENROUTER_PROVIDER_ID))
          ?.auth.apiKey,
      ...(input.openRouterUrl ? { url: input.openRouterUrl } : {}),
    },
    ...(input.grokUrl ? { grokUrl: input.grokUrl } : {}),
    geminiUrl,
    recordUsage: input.recordUsage,
  });
  const calls = new Calls({
    offered: callsOffered(input.build),
    voices: liveVoice,
    firstMate: { converse: (turn) => input.firstMate().converse(turn) },
    card: input.card,
    onEvent: input.onEvent,
    recordUsage: input.recordUsage,
  });
  return { liveVoice, calls };
}
