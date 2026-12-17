import { withAnythingElse } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  drained,
  fakeClockEachTest,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { ANSWER_MISSING_OPENING } from "./captainWakes";

// Outside issue #745, from the reproduction: Got it on the first mate's
// answer note while a reply waits accepts the note for every other message,
// and the first mate's thread line naming the captain's newest message on
// that just-closed note counts as the reply, so no missed-message notice
// goes up. The variants are the reproduction lab's.

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

type Fixture = ReturnType<typeof setup>;
const finish = async (f: Fixture, text = "Noted.") => {
  f.session.emitTurnEnd(text);
  f.session.resolveNextPrompt();
  await tick();
};
const notices = (f: Fixture) =>
  f.supervisor.cards.snapshot().filter((card) => card.id.startsWith("card-ask-"));
const retries = (f: Fixture) =>
  f.session.prompts.filter((prompt) => prompt.includes(ANSWER_MISSING_OPENING));
// A refusal either throws or answers with what passes, so whether a line
// landed is read from the card's thread.
const threadLength = (f: Fixture, id: unknown) =>
  typeof id === "string" ? f.supervisor.cards.thread(id).messages.length : 0;
const emit = async (f: Fixture, call: string, input: Record<string, unknown>) => {
  const before = threadLength(f, input.id);
  await toolsOf(f.specs)
    .get("emit_card")
    ?.execute(call, input)
    .catch(() => undefined);
  return { wrote: threadLength(f, input.id) > before };
};

const ANSWER = {
  id: "plan-answer",
  title: "The release date is Friday",
  body: "<p>The release goes out Friday.</p>",
  answering: true,
};

type Way =
  | "no-reply"
  | "answer-then-got-it"
  | "full-revision"
  | "reply-alone"
  | "obedient"
  | "words-ride-got-it"
  | "new-card";

async function run(way: Way) {
  const f = setup({ silent: true });
  await f.agent.converse("when does the release go out?");
  await emit(f, "c0", ANSWER);
  await finish(f, "Answered on the card.");
  await tick();
  const card = f.supervisor.cards.snapshot().find((entry) => entry.title === ANSWER.title);
  if (!card) throw new Error("answer note not up");

  if (way === "no-reply") {
    vi.advanceTimersByTime(1_000);
    f.supervisor.pressNote(card.id);
    await tick();
    await tick();
    return { f, card, asked: 0 };
  }

  if (way === "words-ride-got-it") {
    vi.advanceTimersByTime(1_000);
    f.supervisor.pressNote(card.id, undefined, {
      answers: withAnythingElse([], "which time on Friday?"),
    });
    await tick();
    await drained(f.session, 2);
    const asked = f.supervisor.cards.thread(card.id).messages.at(-1)?.id ?? 0;
    return { f, card, asked };
  }

  vi.advanceTimersByTime(1_000);
  f.supervisor.cardActions.replyToCard(card.id, "which time on Friday?");
  await tick();
  await drained(f.session, 2);
  const asked = f.supervisor.cards.thread(card.id).messages.at(-1)?.id ?? 0;

  if (way === "answer-then-got-it") {
    await emit(f, "c1", {
      ...ANSWER,
      id: card.id,
      reply: "At 9 AM Pacific.",
      answers_message: asked,
    });
    await finish(f, "Answered in the thread.");
    await tick();
    vi.advanceTimersByTime(1_000);
    f.supervisor.pressNote(card.id);
    await tick();
    await tick();
    return { f, card, asked };
  }

  vi.advanceTimersByTime(600);
  f.supervisor.pressNote(card.id);
  await tick();

  const answer =
    way === "full-revision" || way === "obedient"
      ? { ...ANSWER, id: card.id, reply: "At 9 AM Pacific.", answers_message: asked }
      : way === "new-card"
        ? {
            id: "release-time",
            title: "Friday's release goes out at 9 AM",
            body: "<p>9 AM Pacific.</p>",
            answering: true,
          }
        : { id: card.id, reply: "At 9 AM Pacific.", answers_message: asked };
  await emit(f, "c1", answer);
  await finish(f, "Answered in the thread.");
  await tick();
  await tick();
  return { f, card, asked };
}

async function playRetries(f: Fixture, act?: (prompt: string) => Promise<void>) {
  for (let n = 0; n < 6; n += 1) {
    for (let i = 0; i < 30 && !f.session.isStreaming(); i += 1) await tick();
    if (!f.session.isStreaming()) break;
    const prompt = f.session.prompts.at(-1) ?? "";
    if (act) await act(prompt);
    await finish(f, "Already answered.");
    await tick();
    await tick();
  }
}

const covered = (f: Fixture) => f.tasks.capture.listAsks().map((ask) => ask.delivery);

describe("Got it on an answer note while a reply waits (#745)", () => {
  it("accepts the note when Got it has no reply waiting, with no notice", async () => {
    const { f } = await run("no-reply");
    await playRetries(f);
    expect(covered(f)).toEqual(["covered"]);
    expect(retries(f)).toEqual([]);
    expect(notices(f)).toEqual([]);
  });

  it("keeps both messages answered when the thread answer lands before Got it", async () => {
    const { f } = await run("answer-then-got-it");
    await playRetries(f);
    expect(covered(f)).toEqual(["covered", "covered"]);
    expect(retries(f)).toEqual([]);
    expect(notices(f)).toEqual([]);
  });

  it("accepts the original message on Got it, and a later thread line covers the reply", async () => {
    const { f, card, asked } = await run("full-revision");
    expect(f.tasks.capture.listAsks()[0]?.delivery).toBe("covered");
    expect(f.tasks.capture.listAsks()[0]?.acceptedAt).not.toBeNull();
    expect(f.tasks.capture.listAsks()[1]?.acceptedAt).toBeNull();
    await playRetries(f, async (prompt) => {
      expect(prompt).toContain("which time on Friday?");
      const landed = await emit(f, "r-reply", {
        id: card.id,
        reply: "At 9 AM Pacific.",
        answers_message: asked,
      });
      expect(landed.wrote).toBe(true);
    });
    expect(covered(f)).toEqual(["covered", "covered"]);
    expect(
      f.tasks.capture
        .listAsks()[1]
        ?.deliveryFacts.entries.some(
          (entry) => entry.outcome === "action" && entry.kind === "reply",
        ),
    ).toBe(true);
    expect(notices(f)).toEqual([]);
  });

  it("counts a reply alone on the just-closed note as the waiting message's reply", async () => {
    const { f } = await run("reply-alone");
    await playRetries(f);
    expect(covered(f)).toEqual(["covered", "covered"]);
    expect(
      f.tasks.capture
        .listAsks()[1]
        ?.deliveryFacts.entries.some(
          (entry) => entry.outcome === "action" && entry.kind === "reply",
        ),
    ).toBe(true);
    expect(retries(f)).toEqual([]);
    expect(notices(f)).toEqual([]);
  });

  it("covers the reply when the retry does what its wake asks, with no notice", async () => {
    const { f, card, asked } = await run("obedient");
    await playRetries(f, async (prompt) => {
      const landed = prompt.includes('verbatim: "which time on Friday?')
        ? await emit(f, "r-reply", {
            id: card.id,
            reply: "At 9 AM Pacific.",
            answers_message: asked,
          })
        : await emit(f, "r-first", { ...ANSWER, id: card.id });
      expect(landed.wrote, prompt.slice(0, 240)).toBe(true);
    });
    expect(covered(f)).toEqual(["covered", "covered"]);
    expect(notices(f)).toEqual([]);
  });

  it("accepts the note when the words ride Got it, and the thread line covers those words", async () => {
    const { f, card, asked } = await run("words-ride-got-it");
    const landed = await emit(f, "c1", {
      id: card.id,
      reply: "At 9 AM Pacific.",
      answers_message: asked,
    });
    expect(landed.wrote).toBe(true);
    await finish(f, "Answered in the thread.");
    await tick();
    await tick();
    await playRetries(f);
    expect(covered(f)).toEqual(["covered", "covered"]);
    expect(notices(f)).toEqual([]);
  });

  it("accepts the original message on Got it when the reply is answered on a new card", async () => {
    const { f } = await run("new-card");
    await playRetries(f);
    expect(covered(f)).toEqual(["covered", "covered"]);
    expect(f.tasks.capture.listAsks()[0]?.acceptedAt).not.toBeNull();
    expect(notices(f)).toEqual([]);
  });

  // Bounded check of the reply rule: the line names the newest message, an
  // older captain message, or none. Only the newest on the closed note is a reply.
  it("counts only a line naming the newest message on the closed note as the reply", async () => {
    const targets = ["newest", "older", "none"] as const;
    for (const target of targets) {
      const f = setup({ silent: true });
      await f.agent.converse("when does the release go out?");
      await emit(f, "c0", ANSWER);
      await finish(f);
      await tick();
      const card = f.supervisor.cards.snapshot().find((entry) => entry.title === ANSWER.title);
      if (!card) throw new Error("answer note not up");
      vi.advanceTimersByTime(1_000);
      f.supervisor.cardActions.replyToCard(card.id, "which time on Friday?");
      await tick();
      await drained(f.session, 2);
      const older = f.supervisor.cards.thread(card.id).messages.at(-1)?.id ?? 0;
      await emit(f, "c-older", {
        id: card.id,
        reply: "At 9 AM Pacific.",
        answers_message: older,
      });
      await finish(f, "Answered the first reply.");
      await tick();
      vi.advanceTimersByTime(1_000);
      f.supervisor.cardActions.replyToCard(card.id, "and which room?");
      await tick();
      await drained(f.session, 3);
      const newest = f.supervisor.cards.thread(card.id).messages.at(-1)?.id ?? 0;
      vi.advanceTimersByTime(600);
      f.supervisor.pressNote(card.id);
      await tick();
      const named = target === "newest" ? newest : target === "older" ? older : undefined;
      const landed = await emit(f, "c1", {
        id: card.id,
        reply: "Room 4.",
        ...(named !== undefined ? { answers_message: named } : {}),
      });
      await finish(f);
      await tick();
      const replyAsk = f.tasks.capture.listAsks().find((ask) => ask.text === "and which room?");
      const kinds =
        replyAsk?.deliveryFacts.entries
          .filter((entry) => entry.outcome === "action")
          .map((entry) => entry.kind) ?? [];
      if (target === "newest") {
        expect(landed.wrote).toBe(true);
        expect(kinds).toContain("reply");
        expect(replyAsk?.delivery).toBe("covered");
        expect(notices(f)).toEqual([]);
      } else if (target === "older") {
        expect(landed.wrote).toBe(false);
        expect(kinds).not.toContain("reply");
        expect(replyAsk?.acceptedAt ?? null).toBeNull();
      } else {
        expect(landed.wrote).toBe(true);
        expect(kinds).not.toContain("reply");
        expect(replyAsk?.delivery).not.toBe("covered");
        expect(replyAsk?.acceptedAt ?? null).toBeNull();
      }
    }
  });
});
