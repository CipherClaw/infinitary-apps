import { generateKeyPairSync, randomUUID } from "node:crypto";
import { CONTRACT_CHANGES } from "@core/connection/contractChanges";
import type { HomeLinkOptions } from "@core/devices/homeLink";
import { JoinedHome } from "@core/devices/joinedHome";
import { ROWS_DECISION_TASK } from "@core/secrets/approvals";
import type { MacApproverHost } from "@core/secrets/approverKey";
import type { UpdateChecker } from "@core/update/updateChecker";
import type { Card } from "@shared/cards";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { SECRET_MAC_WORDS, SECRETS_WORDS } from "@shared/secrets";
import { afterEach, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ViewBackend } from "./viewBackend";

// Found while reproducing outside report #212 (INF-8347): a window on
// another computer drew a Secrets use card it read at its start or after a
// reload with every answer the first mate's computer offers, Always allow
// included, and no line saying where to answer, until the next card push;
// docs/view.md says such a window offers only the answers it gives. Here the
// window's own list read goes through `ViewBackend.dispatch` with the real
// `MacApprover`; the other computer is a stand-in link and the approval key a
// disposable custody, so no Keychain or Touch ID is reached.

const HOME = "MacBook Pro";
const USE_CARD = "card-secrets-use-req-1";
const PASSES = {
  once: "allow-once:11111111-1111-4111-8111-111111111111",
  deny: "deny:22222222-2222-4222-8222-222222222222",
  always: "allow-always:33333333-3333-4333-8333-333333333333",
  task: "allow-task:44444444-4444-4444-8444-444444444444",
};

/** A use card as the first mate's computer raises it, every answer it offers there. */
const useCard: Card = {
  id: USE_CARD,
  author: "host",
  priority: 70,
  status: "ready",
  createdAt: 1,
  meta: "Deploy the site",
  title: "Give the Deploy token to sh?",
  body: "<p>Secret: Deploy token as KEY</p>",
  actions: [
    { id: PASSES.once, label: SECRETS_WORDS.once, default: true, variant: "primary" },
    { id: PASSES.deny, label: SECRETS_WORDS.deny, variant: "ghost" },
    { id: PASSES.always, label: SECRETS_WORDS.always, variant: "ghost" },
    { id: PASSES.task, label: SECRETS_WORDS.task, variant: "ghost" },
  ],
};

const notUsed = (action: keyof UpdateChecker) => () => {
  throw new Error(`The update checker's ${action} is not used by this test.`);
};
const unusedUpdates: UpdateChecker = {
  getStatus: notUsed("getStatus"),
  checkNow: notUsed("checkNow"),
  setChannel: notUsed("setChannel"),
  openReleasePage: notUsed("openReleasePage"),
  install: notUsed("install"),
  later: notUsed("later"),
};

const views: ViewBackend[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.dispose();
});

type Answers = (channel: string, args: unknown[]) => unknown;

/**
 * A window joined to a stand-in first mate's computer named `HOME`, which
 * answers each request with `answers`; `approver` is this computer's own
 * approval key, or none where it cannot keep one.
 */
function windowOf(answers: Answers, approver?: MacApproverHost) {
  const asked: [string, unknown[]][] = [];
  const told: [string, unknown][] = [];
  let hear: HomeLinkOptions["onPush"] = () => {};
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-cards-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: null,
      joinedAt: 1,
    },
    broadcast: (channel, payload) => told.push([channel, payload]),
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    updates: unusedUpdates,
    ...(approver ? { approver: () => approver } : {}),
    link: (options) => {
      hear = options.onPush;
      return {
        start: () => {},
        state: () => ({
          contact: "in-reach",
          access: "full",
          homeVersion: PROTOCOL_VERSION,
          homeChanges: [...CONTRACT_CHANGES.names],
          name: HOME,
          takesWork: null,
          onHomeMac: null,
          heardAt: null,
          removed: false,
        }),
        invoke: (async (channel: string, args: unknown[]) => {
          asked.push([channel, args]);
          return answers(channel, args);
        }) as never,
        leave: async () => true,
        close: () => {},
      };
    },
  });
  views.push(view);
  const cardsTold = () =>
    told.filter(([channel]) => channel === "inf:cards").map(([, cards]) => cards as Card[]);
  const push = (channel: string, payload: unknown) => hear(channel as never, payload, false);
  return { view, asked, push, cardsTold };
}

const labels = (cards: unknown) =>
  (cards as Card[]).map((card) => card.actions.map((a) => a.label));

/** An approval key this computer keeps, and the home's answer that it holds it. */
function approvingKey() {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const key = {
    device: randomUUID(),
    privateKey: pair.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    publicKey: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
  const custody = disposableCustody();
  custody.slots.set("root", Buffer.from(JSON.stringify(key)));
  const host: MacApproverHost = {
    custody,
    authentication: { available: async () => true, confirm: async () => true },
  };
  const approvals = {
    availability: "available",
    home: "home-1",
    device: { label: "MacBook Air", generation: 1, key: key.publicKey },
    offered: true,
    asked: false,
    waiting: [],
    formats: [ROWS_DECISION_TASK],
  };
  return { host, approvals };
}

it("draws a use card read at the window's start with only Not now and where to answer, where this computer cannot approve", async () => {
  const { view, asked } = windowOf((channel) => {
    if (channel === "inf:cards:list") return [useCard];
    if (channel === "inf:secrets:approvals") return { waiting: [] };
    return {};
  });

  const listed = (await view.dispatch("inf:cards:list", [])) as Card[];
  expect(labels(listed)).toEqual([[SECRETS_WORDS.deny]]);
  expect(listed[0]?.body).toContain(SECRET_MAC_WORDS.cannotApprove(HOME));

  // A reload reads the list again and draws it the same way.
  expect(labels(await view.dispatch("inf:cards:list", []))).toEqual([[SECRETS_WORDS.deny]]);

  // An Allow pressed anyway is refused here with the same words, and never reaches the home.
  expect(await view.dispatch("inf:cards:act", [USE_CARD, PASSES.once, "card"] as never)).toEqual({
    refusal: SECRET_MAC_WORDS.cannotApprove(HOME),
  });
  expect(asked.filter(([channel]) => channel === "inf:cards:act")).toEqual([]);
});

it("redraws a use card read at the window's start with Only this time once it reads that this computer approves", async () => {
  const { host, approvals } = approvingKey();
  const { view, push, cardsTold } = windowOf((channel) => {
    if (channel === "inf:cards:list") return [useCard];
    if (channel === "inf:secrets:approvals") return approvals;
    return {};
  }, host);

  // Read before this computer's standing is: it offers no Allow yet.
  expect(labels(await view.dispatch("inf:cards:list", []))).toEqual([[SECRETS_WORDS.deny]]);

  // Its standing read, as at each welcome or Secrets change, redraws the cards the list gave.
  push("inf:secrets:changed", {});
  await vi.waitFor(() => expect(cardsTold().length).toBeGreaterThan(0));
  const redrawn = cardsTold().at(-1);
  expect(labels(redrawn)).toEqual([[SECRETS_WORDS.once, SECRETS_WORDS.deny, SECRETS_WORDS.task]]);
  expect(redrawn?.[0]?.body).toContain(SECRET_MAC_WORDS.saveOnHomeTask(HOME));

  // A list read once the standing is known draws the same answers at once.
  expect(labels(await view.dispatch("inf:cards:list", []))).toEqual([
    [SECRETS_WORDS.once, SECRETS_WORDS.deny, SECRETS_WORDS.task],
  ]);
});

it("keeps a push that overtook a list read as the cards it redraws", async () => {
  const { host, approvals } = approvingKey();
  let answerList: ((cards: Card[]) => void) | undefined;
  const { view, push, cardsTold } = windowOf((channel) => {
    if (channel === "inf:cards:list") return new Promise((resolve) => (answerList = resolve));
    if (channel === "inf:secrets:approvals") return approvals;
    return {};
  }, host);

  const reading = view.dispatch("inf:cards:list", []);
  await vi.waitFor(() => expect(answerList).toBeDefined());
  // The use is answered there while the read is out: the push says no card waits.
  push("inf:cards", []);
  answerList?.([useCard]);
  expect(labels(await reading)).toEqual([[SECRETS_WORDS.deny]]);

  const told = cardsTold().length;
  push("inf:secrets:changed", {});
  await vi.waitFor(() => expect(cardsTold().length).toBeGreaterThan(told));
  expect(cardsTold().at(-1)).toEqual([]);
});
