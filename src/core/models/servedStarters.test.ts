// Intent: the captain's direction C on INF-1904, "a starter list served by
// us so defaults move for every install without a release".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { putServedStarters, type ServedStarters, STARTER_SLOTS } from "@shared/modelSlots";
import { afterEach, describe, expect, it } from "vitest";
import { type AccountModels, ModelSlots } from "../routing/modelSlots";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import {
  CODEX_MODELS_CLIENT_VERSION,
  codexListReader,
  putServedCodexClientVersion,
} from "./piAccountLists";
import { createServedStarters, STARTERS_REFRESH_MS } from "./servedStarters";

afterEach(() => {
  putServedStarters(null);
  putServedCodexClientVersion(undefined);
});

/** The Codex starter ids, each one Pi bundles. */
const codexIds = ["gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-luna"];

/** A served file that moves Codex's medium back from Terra to Sol and names no other provider. */
const served: ServedStarters = {
  schema: 1,
  starters: {
    "openai-codex": {
      "gpt-6-astra": ["premium"],
      "gpt-6.1-sol": ["high", "medium"],
      "gpt-6-luna": ["low"],
    },
  },
};

function account(providerId: string, ids: readonly string[]): AccountModels {
  return {
    accountId: `acct-${providerId}`,
    accountLabel: "personal",
    providerId,
    models: ids.map((id) => ({ provider: providerId, id })),
  };
}

const claude = account("anthropic-claude", Object.keys(STARTER_SLOTS["anthropic-claude"] ?? {}));

function feed(...answers: (Response | Error)[]) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    calls.push(String(input));
    const next = answers.shift();
    if (!next) throw new Error("no answer left");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function setup(accounts: AccountModels[]) {
  const settings = new SettingsStore(openInMemoryDatabase());
  let now = Date.parse("2026-10-29T18:00:00Z");
  const slots = new ModelSlots({
    settings,
    accounts: () => accounts,
    quotaModels: () => undefined,
    now: () => now,
  });
  return {
    settings,
    slots,
    clock: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("the served starter list", () => {
  it("seeds a first-seen model from its served level while unnamed providers keep the shipped rows", async () => {
    const { settings, slots, clock } = setup([account("openai-codex", codexIds), claude]);
    const { fetchImpl } = feed(json(served));
    await createServedStarters({ settings, fetchImpl, now: clock }).refresh();

    slots.reconcile();

    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-sol" })).toEqual([
      "high",
      "medium",
    ]);
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-terra" })).toEqual([]);
    expect(slots.slotsOf({ provider: "anthropic-claude", id: "claude-opus-5-5" })).toEqual(
      STARTER_SLOTS["anthropic-claude"]?.["claude-opus-5-5"],
    );
  });

  it("never rewrites a level an install already saved", async () => {
    const { settings, slots, clock } = setup([account("openai-codex", codexIds)]);
    slots.reconcile();
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-terra" })).toEqual(
      STARTER_SLOTS["openai-codex"]?.["gpt-6.1-terra"],
    );
    const { fetchImpl } = feed(json(served));
    await createServedStarters({ settings, fetchImpl, now: clock }).refresh();

    slots.reconcile();

    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-terra" })).toEqual(
      STARTER_SLOTS["openai-codex"]?.["gpt-6.1-terra"],
    );
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-sol" })).toEqual(
      STARTER_SLOTS["openai-codex"]?.["gpt-6.1-sol"],
    );
    // Resetting to the defaults is the person's own way to take the served levels.
    slots.reset("openai-codex");
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-terra" })).toEqual([]);
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-sol" })).toEqual([
      "high",
      "medium",
    ]);
  });

  it("keeps the last answer through a start with no network", async () => {
    const { settings, slots, clock } = setup([account("openai-codex", codexIds)]);
    await createServedStarters({
      settings,
      fetchImpl: feed(json(served)).fetchImpl,
      now: clock,
    }).refresh();
    putServedStarters(null);

    const offline = feed(new TypeError("fetch failed"));
    await createServedStarters({ settings, fetchImpl: offline.fetchImpl, now: clock }).refresh();
    slots.reconcile();

    expect(offline.calls).toEqual([]);
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-terra" })).toEqual([]);
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-sol" })).toEqual([
      "high",
      "medium",
    ]);
  });

  it("asks again after a day; a failed or unreadable answer keeps the list and a 404 withdraws it", async () => {
    const { settings, slots, clock, advance } = setup([account("openai-codex", codexIds)]);
    const { calls, fetchImpl } = feed(
      json(served),
      new TypeError("fetch failed"),
      new Response("Bad gateway", { status: 502 }),
      json({ schema: 1, starters: { "openai-codex": { "gpt-6.1-terra": ["middle"] } } }),
      new Response("404: Not Found", { status: 404 }),
    );
    const reader = createServedStarters({ settings, fetchImpl, now: clock });
    const terraStarts = () => {
      slots.reset("openai-codex");
      return slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-terra" });
    };

    await reader.refresh();
    await reader.refresh();
    expect(calls).toHaveLength(1);

    for (const unanswered of ["network", "502", "bad slot"]) {
      advance(STARTERS_REFRESH_MS);
      await reader.refresh();
      expect(terraStarts(), unanswered).toEqual([]);
    }
    expect(calls).toHaveLength(4);

    await reader.refresh();
    expect(calls).toHaveLength(5);
    expect(terraStarts()).toEqual(STARTER_SLOTS["openai-codex"]?.["gpt-6.1-terra"]);
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-sol" })).toEqual(
      STARTER_SLOTS["openai-codex"]?.["gpt-6.1-sol"],
    );
  });
});

// Intent: INF-12506's finding 1, which the captain chose to build: "the Codex
// client version Infinitary asks as comes with the served starter list
// (shipped value as fallback, never lower)", so a new Codex model reaches
// every install without a release.
describe("the served Codex client version", () => {
  // Codex's own rows (openai/codex models.json, 2026-12-11, and a Pro
  // account's list on 2026-11-17), each with the client version it needs.
  const rows: { slug: string; minimal_client_version: string }[] = [
    ...JSON.parse(readFileSync(join(__dirname, "fixtures", "codexCatalogGpt63Astra.json"), "utf8"))
      .models,
    ...JSON.parse(readFileSync(join(__dirname, "fixtures", "codexProAccountList.json"), "utf8"))
      .models,
  ];

  function atOrAbove(version: string, floor: string): boolean {
    const [a, b] = [version, floor].map((value) => value.split(".").map(Number));
    for (let i = 0; i < 3; i++) {
      const delta = (a?.[i] ?? 0) - (b?.[i] ?? 0);
      if (delta !== 0) return delta > 0;
    }
    return true;
  }

  /** Codex's list as a stand-in answers it: every row the version asked as may see. */
  function codexList() {
    const asked: string[] = [];
    const reader = codexListReader({
      resolveAuth: async () => ({ apiKey: "token", usingOAuth: true }),
      http: async (url) => {
        const version = new URL(url).searchParams.get("client_version") ?? "0";
        asked.push(version);
        return {
          status: 200,
          json: { models: rows.filter((row) => atOrAbove(version, row.minimal_client_version)) },
        };
      },
    });
    const read = async () => {
      const result = await reader({ accountId: "a", providerId: "openai-codex" });
      return result.status === "ok" ? result.models.map((model) => model.id) : [];
    };
    return { asked, read };
  }

  it("asks Codex's list as a newer served version, with no release", async () => {
    const { settings, clock } = setup([]);
    const { fetchImpl } = feed(json({ ...served, codexClientVersion: "0.178.0" }));
    await createServedStarters({ settings, fetchImpl, now: clock }).refresh();

    const codex = codexList();
    await codex.read();

    expect(codex.asked).toEqual(["0.178.0"]);
  });

  it("never asks as a version lower than the shipped one", async () => {
    const { settings, clock } = setup([]);
    // 0.169.0 is the version that hid GPT-6.3 Astra on Dec 11.
    const { fetchImpl } = feed(json({ ...served, codexClientVersion: "0.169.0" }));
    await createServedStarters({ settings, fetchImpl, now: clock }).refresh();

    const codex = codexList();
    const ids = await codex.read();

    expect(codex.asked).toEqual([CODEX_MODELS_CLIENT_VERSION]);
    expect(ids).toContain("gpt-6.3-astra");
  });

  it("drops a value that is not a version and keeps the served levels", async () => {
    const { settings, slots, clock } = setup([account("openai-codex", codexIds)]);
    const { fetchImpl } = feed(json({ ...served, codexClientVersion: "latest" }));
    await createServedStarters({ settings, fetchImpl, now: clock }).refresh();

    const codex = codexList();
    await codex.read();
    slots.reconcile();

    expect(codex.asked).toEqual([CODEX_MODELS_CLIENT_VERSION]);
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-sol" })).toEqual([
      "high",
      "medium",
    ]);
  });

  it("keeps the served version through a start with no network", async () => {
    const { settings, clock } = setup([]);
    await createServedStarters({
      settings,
      fetchImpl: feed(json({ ...served, codexClientVersion: "0.178.0" })).fetchImpl,
      now: clock,
    }).refresh();
    putServedCodexClientVersion(undefined);

    await createServedStarters({
      settings,
      fetchImpl: feed(new TypeError("fetch failed")).fetchImpl,
      now: clock,
    }).refresh();
    const codex = codexList();
    await codex.read();

    expect(codex.asked).toEqual(["0.178.0"]);
  });

  it("puts only the version in force on a computer that keeps no levels", async () => {
    const { settings, slots, clock } = setup([account("openai-codex", codexIds)]);
    const { fetchImpl } = feed(json({ ...served, codexClientVersion: "0.178.0" }));
    await createServedStarters({ settings, fetchImpl, now: clock, starters: false }).refresh();

    const codex = codexList();
    await codex.read();
    slots.reconcile();

    expect(codex.asked).toEqual(["0.178.0"]);
    expect(slots.slotsOf({ provider: "openai-codex", id: "gpt-6.1-terra" })).toEqual(
      STARTER_SLOTS["openai-codex"]?.["gpt-6.1-terra"],
    );
  });
});
