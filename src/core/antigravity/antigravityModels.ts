import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { ReasoningCapabilities } from "@shared/modelSlots";
import type { CatalogReader, ServedModel } from "../models/servedModels";
import { isOfferedAntigravityModel, type OfferedModel } from "./acpReading";

/**
 * Infinitary's shipped Antigravity catalog (docs/model-lists.md): what an
 * Antigravity account serves until a session, the sign-in or the offer check
 * has named the models the program offers this sign-in, and again whenever
 * that list is not in hand. Gemini models only (INF-3776, kept by INF-7957): Google's
 * ACP page offers its other models only to the editors it lists. The program names a model by its family in its model
 * choice and sets the thinking level apart, so ids carry no level.
 *
 * The program asks Google which models a sign-in may use, whatever its own
 * version, so this names the model choice of its recorded answer
 * (`tests/fixtures/antigravity/session-new.json`). A model Google stops
 * offering is refused at the account's first session, which then hands
 * over the program's own list; replace the fixture with the program's new
 * answer and this list with its model.
 */
export const ANTIGRAVITY_MODELS: ReadonlyArray<{ id: string; name: string }> = [
  // i18n-exempt: a model's own name
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
];

/** Availability contributed by a connected Antigravity account, each model by its name. */
export function antigravityAvailableModels(): { provider: string; id: string; name: string }[] {
  return ANTIGRAVITY_MODELS.map((model) => ({
    provider: ANTIGRAVITY_PROVIDER_ID,
    id: model.id,
    name: model.name,
  }));
}

/**
 * An Antigravity model's thinking menu until the program has named the
 * levels it offers that model (`AntigravityOffers.capabilities`): Low,
 * Medium and High, which a session opening on it clips to what it offers.
 */
export function antigravityReasoningCapabilities(): ReasoningCapabilities {
  return { levels: ["low", "medium", "high"] };
}

/**
 * The models the program last offered each account, Gemini only, and the
 * thinking levels it named for each model (docs/antigravity-client.md,
 * "Thinking levels"). A session hands them over when its conversation opens, as do the sign-in and the
 * background offer check, which open a session with no prompt
 * (`AntigravityAuthBackend.login`, `AntigravityHome.checkOffers`), so the
 * list is the program's own answer on that sign-in
 * (docs/antigravity-client.md, "The model list").
 */
export class AntigravityOffers {
  private readonly offered = new Map<string, ServedModel[]>();
  private readonly heard = new Map<string, number>();
  private readonly levels = new Map<string, Map<string, ReasoningCapabilities>>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Keeps what a session or check saw, with any thinking menus it read by
   * model id; true when it changed what the account offers or a menu.
   */
  note(
    accountId: string,
    models: readonly OfferedModel[],
    levels: ReadonlyMap<string, ReasoningCapabilities> = new Map(),
  ): boolean {
    const gemini = models
      .filter(isOfferedAntigravityModel)
      .map((model) => ({ id: model.id, name: model.name }));
    if (gemini.length === 0) return false;
    let changed = false;
    for (const [modelId, capabilities] of levels) {
      if (this.noteLevels(accountId, modelId, capabilities)) changed = true;
    }
    this.heard.set(accountId, this.now());
    const before = this.offered.get(accountId);
    if (before && sameModels(before, gemini)) return changed;
    this.offered.set(accountId, gemini);
    return true;
  }

  /**
   * Keeps the thinking menu the program named for one of the account's
   * models; true when it changed that model's menu.
   */
  noteLevels(accountId: string, modelId: string, capabilities: ReasoningCapabilities): boolean {
    const byModel = this.levels.get(accountId) ?? new Map<string, ReasoningCapabilities>();
    this.levels.set(accountId, byModel);
    const before = byModel.get(modelId);
    if (before && sameCapabilities(before, capabilities)) return false;
    byModel.set(modelId, capabilities);
    return true;
  }

  /** A model's thinking menu as the program last named it, else the shipped one. */
  capabilities(accountId: string, modelId: string): ReasoningCapabilities {
    return this.levels.get(accountId)?.get(modelId) ?? antigravityReasoningCapabilities();
  }

  /** When the program last named this account's offers, changed or not. */
  heardAt(accountId: string): number | undefined {
    return this.heard.get(accountId);
  }

  /** The runtime read: the last list a session named, else nothing to read yet. */
  reader(): CatalogReader {
    return async ({ accountId }) => {
      const models = this.offered.get(accountId);
      return models ? { status: "ok", models: [...models] } : { status: "skipped" };
    };
  }
}

function sameCapabilities(a: ReasoningCapabilities, b: ReasoningCapabilities): boolean {
  return a.fixed === b.fixed && a.levels.join() === b.levels.join();
}

function sameModels(a: readonly ServedModel[], b: readonly ServedModel[]): boolean {
  return a.length === b.length && a.every((model, index) => model.id === b[index]?.id);
}
