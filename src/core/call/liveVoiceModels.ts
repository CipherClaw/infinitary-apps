import { OPENROUTER_PROVIDER_ID } from "@shared/budgetProviders";
import type { FmUsage } from "@shared/events";
import {
  GPT_LIVE_MODEL,
  GROK_VOICE_MODEL,
  GROK_VOICE_NAME,
  LIVE_VOICE_APPROVAL_VERSION,
  LIVE_VOICE_GROK_PROVIDER,
  type LiveVoiceCheck,
  type LiveVoiceKeyState,
  type LiveVoiceModel,
  type LiveVoicePick,
  type LiveVoiceSet,
  type LiveVoiceSettings,
  type LiveVoiceView,
  liveVoiceApproved,
  NOVA_VOICE_MODELS,
  OPENAI_VOICE_MODELS,
  OPENROUTER_GROK_VOICE_MODEL,
} from "@shared/liveVoice";
import { BEDROCK_PROVIDER_ID } from "@shared/providers";
import type { BedrockVoicePlace, ConnectNova } from "../pi/bedrockVoice";
import type { OpenAiVoice } from "../pi/openAiVoiceSocket";
import type { ModelRuntime } from "../pi/types";
import { CALL_SETUP, TEST_CALL_RESULT, TEST_CALL_WORDS } from "../prompts/liveVoiceCall";
import { requestHeaders } from "../quota/http";
import type { SettingsStore } from "../storage/settingsStore";
import { openGptLiveVoice } from "./gptLiveVoice";
import type { GeminiLiveModel, LiveVoiceKeys } from "./liveVoiceKeys";
import { openNovaVoice } from "./novaVoice";
import {
  GROK_REALTIME,
  OPENAI_REALTIME,
  type OpenSocket,
  openGeminiVoice,
  openRealtimeVoice,
  openSocket,
  REFUSED_SETUP,
  type Socket,
  type VoiceEvents,
  VoiceRefused,
  type VoiceSession,
  type VoiceSetup,
  VoiceUnreachable,
} from "./voiceSession";

/**
 * Live voice models (docs/live-voice.md): the list Settings shows, built
 * from this computer's Grok subscription sign-ins, the Gemini key kept for
 * Live voice, and its Amazon Bedrock, OpenAI and OpenRouter accounts; the
 * pick, kept only after its approval and one test call; and the session a
 * call opens on it.
 */

/** xAI's realtime address, or a stand-in's. */
export const XAI_REALTIME_URL = "wss://api.x.ai/v1/realtime";

/** OpenRouter's realtime address, or a stand-in's. */
export const OPENROUTER_REALTIME_URL = "wss://openrouter.ai/api/alpha/realtime";

/** Gemini Live's address for a one-session token, under Google's API host. */
export const GEMINI_LIVE_PATH =
  "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

/** How long a test call may take to speak and call work. */
export const TEST_CALL_MS = 20_000;

/**
 * How long a test call's first try may go with neither speech nor work. A
 * voice answers within a few seconds, and GPT-Live lets the opening words of
 * about one session in ten pass in silence for good.
 */
export const SILENT_TRY_MS = 8_000;

/** The usage purpose a test call's tokens land under (docs/usage.md). */
export const LIVE_VOICE_CHECK_PURPOSE = "live-voice-check";

/** An account as the list reads it: what it signs in with, on or off, here. */
export type VoiceAccount = { id: string; enabled: boolean; kind: string; connected?: boolean };

export type LiveVoiceModelsOptions = {
  settings: Pick<
    SettingsStore,
    "getLiveVoice" | "setLiveVoice" | "getLiveVoiceRefusals" | "setLiveVoiceRefusals"
  >;
  keys: LiveVoiceKeys;
  /** This computer's Grok accounts, read at each call. */
  grokAccounts(): VoiceAccount[];
  /** The account's own runtime, whose sign-in the session sends. */
  bindGrok(accountId: string): Promise<Pick<ModelRuntime, "getAuth" | "isUsingOAuth">>;
  /** xAI's realtime address, or a stand-in's. */
  grokUrl?: string;
  /** This computer's Amazon Bedrock accounts, and the stream Nova Sonic talks on. */
  bedrock: {
    accounts(): VoiceAccount[];
    /** Where the account's own AWS sign-in opens one, if anywhere. */
    place(accountId: string): Promise<BedrockVoicePlace | undefined>;
    connect(place: BedrockVoicePlace, model: string): ConnectNova;
  };
  /** The connections to OpenAI with a key, whose owner opens each voice so the key stays there. */
  openAi: {
    accounts(): string[];
    socket(accountId: string, voice: OpenAiVoice): Promise<Socket>;
  };
  openRouter: {
    accounts(): VoiceAccount[];
    key(accountId: string): Promise<string | undefined>;
    /** OpenRouter's realtime address, or a stand-in's. */
    url?: string;
  };
  /** Google's API host, as `https://…`, whose WebSocket address the call opens. */
  geminiUrl: string;
  openSocket?: OpenSocket;
  recordUsage(input: {
    taskId: string;
    accountId?: string;
    model: { provider: string; id: string };
    usage: FmUsage;
  }): void;
  testCallMs?: number;
  silentTryMs?: number;
};

/** A session opened on the pick, and who pays for it. */
export type OpenedVoice = {
  session: VoiceSession;
  model: { provider: string; id: string };
  accountId?: string;
};

/** Why no session opened. */
export class NoVoice extends Error {
  constructor(readonly why: "no-model" | "unavailable" | LiveVoiceCheck) {
    super(typeof why === "string" ? why : why.outcome);
  }
}

const inUse = (account: VoiceAccount) => account.enabled && account.connected !== false;

const refusalKey = (pick: LiveVoicePick) => `${pick.source}/${pick.model}`;

export class LiveVoiceModels {
  private geminiModels: GeminiLiveModel[] = [];
  private geminiKey: LiveVoiceKeyState = "none";
  /** The Bedrock account Nova Sonic talks on, as its saved settings last read. */
  private bedrock: { accountId: string; place: BedrockVoicePlace } | undefined;
  private lastCheck: LiveVoiceCheck | undefined;
  private writes = 0;

  constructor(private readonly options: LiveVoiceModelsOptions) {}

  /** Grok subscription sign-ins on this computer that are on and not known to be signed out. */
  private grokAccounts(): VoiceAccount[] {
    return this.options
      .grokAccounts()
      .filter((account) => inUse(account) && account.kind === "subscription_oauth");
  }

  private openRouterAccount(): VoiceAccount | undefined {
    return this.options.openRouter.accounts().find(inUse);
  }

  /** Reads again what the list needs from outside this process's memory; never throws. */
  async refresh(): Promise<void> {
    await Promise.all([this.refreshGemini(), this.refreshBedrock()]);
  }

  /** The first Bedrock account in use whose AWS sign-in opens a stream. */
  private async refreshBedrock(): Promise<void> {
    let found: typeof this.bedrock;
    for (const account of this.options.bedrock.accounts().filter(inUse)) {
      const place = await this.options.bedrock.place(account.id).catch(() => undefined);
      if (!place) continue;
      found = { accountId: account.id, place };
      break;
    }
    this.bedrock = found;
  }

  /** Google's list of live models, read with the kept key. */
  private async refreshGemini(): Promise<void> {
    if (!this.options.keys.available()) {
      this.geminiKey = "unavailable";
      this.geminiModels = [];
      return;
    }
    if (!this.options.keys.has()) {
      this.geminiKey = "none";
      this.geminiModels = [];
      return;
    }
    const listed = await this.options.keys.models();
    if (listed.ok) {
      this.geminiKey = "kept";
      this.geminiModels = listed.value;
    } else {
      // Only Google's refusal of the key itself says rejected; anything else keeps the last list.
      this.geminiKey = listed.why === "rejected" ? "rejected" : "kept";
      if (listed.why === "rejected") this.geminiModels = [];
    }
  }

  models(): LiveVoiceModel[] {
    const refused = new Set(this.options.settings.getLiveVoiceRefusals());
    const mark = (row: LiveVoiceModel): LiveVoiceModel =>
      refused.has(refusalKey(row)) ? { ...row, refused: true } : row;
    return [
      ...(this.grokAccounts().length > 0
        ? [mark({ source: "xai", model: GROK_VOICE_MODEL, name: GROK_VOICE_NAME })]
        : []),
      ...this.geminiModels.map((row) =>
        mark({ source: "gemini", model: row.model, name: row.name }),
      ),
      ...(this.options.openAi.accounts().length > 0
        ? OPENAI_VOICE_MODELS.map((row) => mark({ source: "openai", ...row }))
        : []),
      ...(this.bedrock ? NOVA_VOICE_MODELS.map((row) => mark({ source: "bedrock", ...row })) : []),
      ...(this.openRouterAccount()
        ? [
            mark({
              source: "openrouter",
              model: OPENROUTER_GROK_VOICE_MODEL,
              name: GROK_VOICE_NAME,
            }),
          ]
        : []),
    ];
  }

  private reachable(pick: LiveVoicePick): boolean {
    return this.models().some((row) => row.source === pick.source && row.model === pick.model);
  }

  view(): LiveVoiceView {
    const settings = this.options.settings.getLiveVoice();
    const pick = settings.pick;
    return {
      pick,
      state: !pick
        ? "none"
        : this.reachable(pick) && liveVoiceApproved(settings, pick.source)
          ? "ready"
          : "unavailable",
      models: this.models(),
      geminiKey: this.geminiKey,
      approvals: settings.approvals,
      approvalVersion: LIVE_VOICE_APPROVAL_VERSION,
      ...(this.lastCheck ? { check: this.lastCheck } : {}),
    };
  }

  /**
   * A write from Settings. A new pick asks its model one test call first and
   * is saved only once the model spoke and called work; an approval the
   * screen just gave is saved with it. A later write the person makes while
   * the test call is out wins.
   */
  async set(sent: LiveVoiceSet): Promise<LiveVoiceView> {
    const write = ++this.writes;
    const before = this.options.settings.getLiveVoice();
    const approvals =
      sent.pick && sent.approve
        ? {
            ...before.approvals,
            [sent.pick.source]: Math.min(sent.approve, LIVE_VOICE_APPROVAL_VERSION),
          }
        : before.approvals;
    const next: LiveVoiceSettings = { version: 1, pick: sent.pick, approvals };
    this.lastCheck = undefined;
    const changed =
      sent.pick &&
      (before.pick?.source !== sent.pick.source || before.pick.model !== sent.pick.model);
    if (sent.pick && changed) {
      // i18n-exempt: Settings opens the approval screen first, so only a hand-made call meets this
      if (!liveVoiceApproved(next, sent.pick.source)) throw new Error("approve this model first");
      const check = await this.testCall(sent.pick);
      if (write !== this.writes) return this.view();
      this.lastCheck = check;
      this.markRefusal(sent.pick, check.outcome === "refused");
      if (check.outcome !== "passed") return this.view();
    }
    // A pick that passed saves itself and the approval onto the row as it stands now.
    const now = this.options.settings.getLiveVoice();
    this.options.settings.setLiveVoice({
      version: 1,
      pick: sent.pick,
      approvals: { ...now.approvals, ...approvals },
    });
    return this.view();
  }

  private markRefusal(pick: LiveVoicePick, refused: boolean): void {
    const key = refusalKey(pick);
    const saved = this.options.settings.getLiveVoiceRefusals().filter((entry) => entry !== key);
    this.options.settings.setLiveVoiceRefusals(refused ? [...saved, key] : saved);
  }

  /** The Gemini key from Settings' form; the list is read again with it. */
  async setKey(key: string): Promise<LiveVoiceView> {
    await this.options.keys.set(key);
    await this.refreshGemini();
    return this.view();
  }

  async removeKey(): Promise<LiveVoiceView> {
    await this.options.keys.remove();
    await this.refreshGemini();
    return this.view();
  }

  /**
   * Opens a session on the pick for a call. Throws `NoVoice` when there is
   * no pick, its source is not approved, or its sign-in or key is gone.
   */
  async open(setup: VoiceSetup, events: VoiceEvents): Promise<OpenedVoice> {
    const settings = this.options.settings.getLiveVoice();
    const pick = settings.pick;
    if (!pick) throw new NoVoice("no-model");
    if (!liveVoiceApproved(settings, pick.source)) throw new NoVoice("unavailable");
    return this.openOn(pick, setup, events);
  }

  private openOn(
    pick: LiveVoicePick,
    setup: VoiceSetup,
    events: VoiceEvents,
  ): Promise<OpenedVoice> {
    switch (pick.source) {
      case "xai":
        return this.openGrok(pick.model, setup, events);
      case "gemini":
        return this.openGemini(pick.model, setup, events);
      case "bedrock":
        return this.openNova(pick.model, setup, events);
      case "openai":
        return this.openOpenAi(pick.model, setup, events);
      case "openrouter":
        return this.openOpenRouter(pick.model, setup, events);
    }
  }

  private async openNova(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
  ): Promise<OpenedVoice> {
    await this.refreshBedrock();
    const held = this.bedrock;
    if (!held) throw new NoVoice({ outcome: "unreachable", reason: "no-account" });
    const session = await this.guard(() =>
      openNovaVoice({ connect: this.options.bedrock.connect(held.place, model), setup, events }),
    );
    return {
      session,
      model: { provider: BEDROCK_PROVIDER_ID, id: model },
      accountId: held.accountId,
    };
  }

  private async openOpenAi(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
  ): Promise<OpenedVoice> {
    const accountId = this.options.openAi.accounts()[0];
    if (!accountId) throw new NoVoice({ outcome: "unreachable", reason: "no-account" });
    const open = (voice: OpenAiVoice) => this.options.openAi.socket(accountId, voice);
    const session = await this.guard(async () =>
      model === GPT_LIVE_MODEL
        ? openGptLiveVoice({ socket: await open({ protocol: "live" }), model, setup, events })
        : openRealtimeVoice({
            socket: await open({ protocol: "realtime", model }),
            dialect: OPENAI_REALTIME,
            setup,
            events,
          }),
    );
    return { session, model: { provider: "openai", id: model }, accountId };
  }

  private async openOpenRouter(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
  ): Promise<OpenedVoice> {
    const account = this.openRouterAccount();
    if (!account) throw new NoVoice({ outcome: "unreachable", reason: "no-account" });
    const key = await this.options.openRouter.key(account.id).catch(() => undefined);
    if (!key) throw new NoVoice({ outcome: "unreachable", reason: "sign-in" });
    const url = `${this.options.openRouter.url ?? OPENROUTER_REALTIME_URL}?model=${encodeURIComponent(model)}`;
    const session = await this.guard(() =>
      openRealtimeVoice({
        socket: (this.options.openSocket ?? openSocket)(
          url,
          requestHeaders({ apiKey: key, headers: {}, usingOAuth: false }),
        ),
        dialect: GROK_REALTIME,
        setup,
        events,
      }),
    );
    return {
      session,
      model: { provider: OPENROUTER_PROVIDER_ID, id: model },
      accountId: account.id,
    };
  }

  private async openGrok(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
  ): Promise<OpenedVoice> {
    const account = this.grokAccounts()[0];
    if (!account) throw new NoVoice({ outcome: "unreachable", reason: "no-account" });
    const runtime = await this.options.bindGrok(account.id);
    if (!runtime.isUsingOAuth(LIVE_VOICE_GROK_PROVIDER))
      throw new NoVoice({ outcome: "unreachable", reason: "sign-in" });
    const auth = (await runtime.getAuth(LIVE_VOICE_GROK_PROVIDER))?.auth;
    if (typeof auth?.apiKey !== "string" || !auth.apiKey)
      throw new NoVoice({ outcome: "unreachable", reason: "sign-in" });
    const headers = requestHeaders({
      apiKey: auth.apiKey,
      headers: Object.fromEntries(
        Object.entries(auth.headers ?? {}).flatMap(([key, value]) =>
          typeof value === "string" ? [[key, value] as const] : [],
        ),
      ),
      usingOAuth: true,
    });
    const url = `${this.options.grokUrl ?? XAI_REALTIME_URL}?model=${encodeURIComponent(model)}`;
    const session = await this.guard(() =>
      openRealtimeVoice({
        socket: (this.options.openSocket ?? openSocket)(url, headers),
        dialect: GROK_REALTIME,
        setup,
        events,
      }),
    );
    return {
      session,
      model: { provider: LIVE_VOICE_GROK_PROVIDER, id: model },
      accountId: account.id,
    };
  }

  private async openGemini(
    model: string,
    setup: VoiceSetup,
    events: VoiceEvents,
  ): Promise<OpenedVoice> {
    const token = await this.options.keys.token();
    if (!token.ok) {
      if (token.why === "rejected") this.geminiKey = "rejected";
      throw new NoVoice(
        token.why === "no-key" || token.why === "unavailable"
          ? "unavailable"
          : {
              outcome: "unreachable",
              reason:
                token.why === "rejected"
                  ? "sign-in"
                  : token.why === "limited"
                    ? "limited"
                    : "network",
            },
      );
    }
    const session = await this.guard(() =>
      openGeminiVoice({
        url: `${this.options.geminiUrl.replace(/^http/, "ws")}${GEMINI_LIVE_PATH}`,
        model,
        token: token.value,
        setup,
        events,
        ...(this.options.openSocket ? { open: this.options.openSocket } : {}),
      }),
    );
    return { session, model: { provider: "google", id: model } };
  }

  /** A failed setup, read as one of the fixed outcomes. */
  private async guard(open: () => Promise<VoiceSession>): Promise<VoiceSession> {
    try {
      return await open();
    } catch (error) {
      // A close during setup is also how a provider ends a session for quota
      // or an expired token, so it says nothing about the model.
      if (error instanceof VoiceRefused)
        throw new NoVoice({ outcome: "unreachable", reason: "network" });
      const words = error instanceof Error ? error.message : "";
      // A provider that does not know the model or its request says so before any call.
      if (
        (error instanceof VoiceUnreachable && words === REFUSED_SETUP) ||
        /\b(400|404)\b/.test(words)
      )
        throw new NoVoice({ outcome: "refused" });
      throw new NoVoice({
        outcome: "unreachable",
        reason: /\b(401|403)\b/.test(words)
          ? "sign-in"
          : /\b(402|429)\b/.test(words)
            ? "limited"
            : words === "timeout"
              ? "timeout"
              : "network",
      });
    }
  }

  /**
   * One test call with fixed words: the model passes once it both spoke and
   * called work. A silent first try says nothing about the model, so it gets
   * one more. It carries nothing of the person's; its tokens land under
   * `live-voice-check`.
   */
  async testCall(pick: LiveVoicePick): Promise<LiveVoiceCheck> {
    const limit = this.options.testCallMs ?? TEST_CALL_MS;
    const first = await this.tryTestCall(pick, limit, this.options.silentTryMs ?? SILENT_TRY_MS);
    const check = first === "silent" ? await this.tryTestCall(pick, limit, limit) : first;
    return check === "silent" ? { outcome: "unreachable", reason: "timeout" } : check;
  }

  /** One session; `silent` when `silentMs` went by with neither speech nor work. */
  private async tryTestCall(
    pick: LiveVoicePick,
    limitMs: number,
    silentMs: number,
  ): Promise<LiveVoiceCheck | "silent"> {
    let spoke = false;
    let worked = false;
    let settle: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    let session: VoiceSession | undefined;
    let opened: OpenedVoice | undefined;
    const events: VoiceEvents = {
      audio: () => {
        spoke = true;
        if (worked) settle();
      },
      cut: () => {},
      heard: () => {},
      said: () => {},
      work: (call) => {
        worked = true;
        session?.sendResult(call.id, TEST_CALL_RESULT, true);
        if (spoke) settle();
      },
      usage: (usage) => {
        if (opened)
          this.options.recordUsage({
            taskId: LIVE_VOICE_CHECK_PURPOSE,
            ...(opened.accountId ? { accountId: opened.accountId } : {}),
            model: opened.model,
            usage,
          });
      },
      closed: () => settle(),
    };
    try {
      opened = await this.openOn(pick, { ...CALL_SETUP, typed: TEST_CALL_WORDS }, events);
    } catch (error) {
      return error instanceof NoVoice && typeof error.why !== "string"
        ? error.why
        : { outcome: "unreachable", reason: "network" };
    }
    session = opened.session;
    session.setCard(undefined);
    session.sendText?.(TEST_CALL_WORDS);
    let silent = false;
    const runOut = () => {
      silent = !spoke && !worked;
      settle();
    };
    const timer = setTimeout(runOut, limitMs);
    const quiet = setTimeout(() => {
      if (!spoke && !worked) runOut();
    }, silentMs);
    await done;
    clearTimeout(timer);
    clearTimeout(quiet);
    session.close();
    if (spoke && worked) return { outcome: "passed" };
    if (silent) return "silent";
    // A call that ended with neither speech nor work says nothing about the
    // model, so it marks nothing.
    if (!spoke && !worked) return { outcome: "unreachable", reason: "network" };
    return { outcome: "refused" };
  }
}
