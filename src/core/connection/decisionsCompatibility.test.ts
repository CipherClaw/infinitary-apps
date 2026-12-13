import {
  DEFAULT_DECISIONS,
  type DecisionsView,
  decisionOfferingSchema,
  decisionProviderViewSchema,
  decisionsViewSchema,
} from "@shared/decisions";
import { expect, it } from "vitest";
import { z } from "zod";
import {
  DECISION_CHECKS,
  DECISION_GEMINI,
  DECISION_LAST_USE,
  DECISION_PROVIDERS,
  decisionsFor,
} from "./cardCompatibility";

// Intent: the contract rule that a new member of a closed set breaks an
// older strict view - a view from before `decision-providers` reads the
// Decisions view in the shape it knows, and a current view reads it whole.
const go: DecisionsView = {
  settings: {
    ...DEFAULT_DECISIONS,
    answerer: { kind: "provider", provider: "opencode-go", model: "jev-1.14" },
    egress: { "opencode-go": { enabled: true, consentedVersion: 2 } },
  },
  stateVersion: 1,
  providers: [
    {
      provider: "opencode-go",
      models: [{ id: "jev-1.14", name: "Jev 1.14", vendor: "TypeSafe", inputPrice: 0.042 }],
      state: "ready",
      consented: true,
      last: null,
    },
  ],
  natives: [],
};

/** The Decisions view as a home before `decision-providers` sent it, read as strictly as that view read it. */
const olderViewSchema = decisionsViewSchema.omit({ providers: true }).extend({
  settings: decisionsViewSchema.shape.settings.extend({
    answerer: decisionsViewSchema.shape.settings.shape.answerer.refine(
      (answerer) => answerer.kind !== "provider",
    ),
  }),
});

it("answers an older view on every Decisions channel in the shape it reads strictly", () => {
  for (const channel of [
    "inf:settings:decisions",
    "inf:settings:decisions:set",
    "inf:decisions:key:set",
    "inf:decisions:key:remove",
    "inf:decisions:use:set",
  ]) {
    const older = decisionsFor(channel, go, []) as DecisionsView;
    expect(olderViewSchema.safeParse(older).success).toBe(true);
    expect(older.settings.answerer).toEqual({ kind: "adapted", offering: "auto" });
  }
});

it("answers a current view, and every other channel, unchanged", () => {
  expect(decisionsFor("inf:settings:decisions", go, [DECISION_PROVIDERS, DECISION_CHECKS])).toBe(
    go,
  );
  expect(decisionsFor("inf:settings:look", go, [])).toBe(go);
});

// Intent: plan part offer-checked (INF-8891) - the set call answering with the
// test question's outcome is a contract change, and a view from before it
// reads the answer strictly and sees the setting unchanged after a refusal.
it("answers a view from before decision-checks without the test question's outcome", () => {
  const refused: DecisionsView = {
    ...go,
    providers: [
      {
        provider: "openrouter",
        models: [
          { id: "typesafe/jev-1.13", name: "Jev 1.13", vendor: "TypeSafe", inputPrice: 0.042 },
          {
            id: "respan/span-01",
            name: "Span-01",
            vendor: "Respan",
            inputPrice: 0.02,
            refused: true,
          },
        ],
        state: "ready",
        consented: true,
        last: null,
        check: { model: "respan/span-01", outcome: "refused", reason: "refused" },
      },
    ],
  };
  /** The Decisions view as a home before `decision-checks` sent it, read as strictly. */
  const beforeChecks = decisionsViewSchema.extend({
    providers: z
      .array(
        decisionProviderViewSchema.omit({ check: true }).extend({
          models: z.array(decisionOfferingSchema.omit({ refused: true })),
        }),
      )
      .optional(),
  });
  const older = decisionsFor("inf:settings:decisions:set", refused, [
    DECISION_PROVIDERS,
  ]) as DecisionsView;
  expect(beforeChecks.safeParse(older).success).toBe(true);
  expect(older.settings.answerer).toEqual(go.settings.answerer);
  expect(older.providers?.[0]?.models.map((model) => model.id)).toEqual([
    "typesafe/jev-1.13",
    "respan/span-01",
  ]);
  expect(beforeChecks.safeParse(refused).success).toBe(false);
});

// Intent: plan part gemini-decision-native - a saved Gemini pick must not break
// a view from before it, which reads the model ids strictly.
it("answers a view from before gemini-decision-model with the Gemini pick as auto and no Gemini row", () => {
  const native = (id: "jev" | "gemini") => ({
    id,
    name: id,
    vendor: id,
    keysUrl: "https://example.test/keys",
    state: "ready" as const,
    keyStored: true,
    consented: true,
    last: null,
  });
  const picked: DecisionsView = {
    settings: {
      ...DEFAULT_DECISIONS,
      answerer: { kind: "native", id: "gemini" },
      egress: { gemini: { enabled: true, consentedVersion: 2 } },
    },
    stateVersion: 1,
    providers: [],
    natives: [native("jev"), native("gemini")],
  };
  const older = decisionsFor("inf:settings:decisions", picked, [
    DECISION_PROVIDERS,
    DECISION_CHECKS,
  ]) as DecisionsView;
  expect(older.settings.answerer).toEqual({ kind: "adapted", offering: "auto" });
  expect(older.natives.map((row) => row.id)).toEqual(["jev"]);
  expect(
    decisionsFor("inf:settings:decisions", picked, [
      DECISION_PROVIDERS,
      DECISION_CHECKS,
      DECISION_GEMINI,
    ]),
  ).toBe(picked);
  const jevOnly = {
    ...picked,
    settings: { ...picked.settings, answerer: { kind: "native" as const, id: "jev" as const } },
    natives: [native("jev")],
  };
  expect(
    decisionsFor("inf:settings:decisions", jevOnly, [DECISION_PROVIDERS, DECISION_CHECKS]),
  ).toBe(jevOnly);
});

// Intent: #683 - a last answer now names its use and every answer, and a view
// from before `decision-last-use` reads the last answer strictly, so it gets
// the fields it knows, and a current view gets the whole answer.
it("answers a view from before decision-last-use with the last answer it reads", () => {
  const last = {
    value: "fails",
    tokens: 612,
    at: Date.parse("2026-12-12T16:09:00.000Z"),
    use: "card-reader",
    answers: [
      { question: "clear-sentences", value: "fails" },
      { question: "effect-stated", value: "passes" },
    ],
  };
  const answered: DecisionsView = {
    ...go,
    providers: go.providers?.map((row) => ({ ...row, last })),
    natives: [
      {
        id: "jev",
        name: "Jev",
        vendor: "TypeSafe",
        keysUrl: "https://console.typesafe.ai/keys",
        state: "ready",
        keyStored: true,
        consented: true,
        last,
      },
    ],
  };
  /** The last answer as a view before `decision-last-use` read it, strictly. */
  const lastBefore = z
    .strictObject({ value: z.string(), tokens: z.number().int(), at: z.number() })
    .nullable();
  const beforeLastUse = decisionsViewSchema.extend({
    providers: z.array(decisionProviderViewSchema.extend({ last: lastBefore })).optional(),
    natives: z.array(decisionsViewSchema.shape.natives.element.extend({ last: lastBefore })),
  });
  const older = decisionsFor("inf:settings:decisions", answered, [
    DECISION_PROVIDERS,
    DECISION_CHECKS,
    DECISION_GEMINI,
  ]) as DecisionsView;
  expect(beforeLastUse.safeParse(older).success).toBe(true);
  expect(older.natives[0]?.last).toEqual({ value: "fails", tokens: 612, at: last.at });
  expect(older.providers?.[0]?.last).toEqual({ value: "fails", tokens: 612, at: last.at });
  expect(
    decisionsFor("inf:settings:decisions", answered, [
      DECISION_PROVIDERS,
      DECISION_CHECKS,
      DECISION_GEMINI,
      DECISION_LAST_USE,
    ]),
  ).toBe(answered);
});
