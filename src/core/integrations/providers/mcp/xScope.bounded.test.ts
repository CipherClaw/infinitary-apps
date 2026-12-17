import { describe, expect, it } from "vitest";
import { xSendScope } from "./x";

/**
 * The rule (the approved X plan, "what one yes covers"): a yes to an X send
 * covers another call only when both name one and the same target - the
 * post a reply answers, the direct message conversation, or the person -
 * and every place each call names it holds that one valid id; every other
 * call, a new post among them, is covered only by the identical call.
 *
 * A bounded check: for each of X's three sends, the target placed at none,
 * one or two of the four places the scope reads (the call's top, or under
 * `path`, `params` or `body`), with every value below at each, plus the
 * same with other words, run through the real `xSendScope`. Every pair of
 * calls to one tool is compared, since a yes is kept for its own action.
 * Then every read placement beside one more naming of the target where the
 * scope does not read (under `requestBody`, two levels down, a reply's id
 * outside its `reply` or a message's under `query`, or in camel case), each of which must leave the call
 * covered only as itself. The expected target is worked out here from how
 * each call was built, never from the scope itself.
 */

const PLACES = ["top", "path", "params", "body"] as const;
type Place = (typeof PLACES)[number];

/** Values a call may name its target with, and the id each means, or undefined when it names none. */
const VALUES: readonly [unknown, string | undefined][] = [
  ["1700000000000000002", "1700000000000000002"],
  ["1700000000000000003", "1700000000000000003"],
  [1700, "1700"],
  ["1700", "1700"],
  ["1600000000000000001-1700000000000000002", "1600000000000000001-1700000000000000002"],
  [" 1700", undefined],
  ["17 00", undefined],
  ["", undefined],
  [-1, undefined],
  [1.5, undefined],
  [null, undefined],
  [["1700"], undefined],
  ["../1700", undefined],
];

const SENDS = [
  {
    tool: "create_posts",
    kind: "reply",
    field: "in_reply_to_tweet_id",
    camel: "inReplyToTweetId",
    wrap: "reply",
  },
  {
    tool: "create_direct_messages_by_conversation_id",
    kind: "conversation",
    field: "dm_conversation_id",
    camel: "dmConversationId",
  },
  {
    tool: "create_direct_messages_by_participant_id",
    kind: "person",
    field: "participant_id",
    camel: "participantId",
  },
] as const;
type Send = (typeof SENDS)[number];

/** Places a call may name its target that the scope does not read. */
const UNREAD = ["requestBody", "deep", "flat", "camel"] as const;

function placeUnread(
  input: Record<string, unknown>,
  where: (typeof UNREAD)[number],
  send: Send,
  value: unknown,
) {
  const named = "wrap" in send ? { [send.wrap]: { [send.field]: value } } : { [send.field]: value };
  if (where === "requestBody") input.requestBody = named;
  else if (where === "deep") input.body = { ...((input.body as object) ?? {}), data: named };
  else if (where === "flat")
    if ("wrap" in send)
      // A reply's id outside its reply object; a direct message's under a query of its own.
      input[send.field] = value;
    else input.query = { [send.field]: value };
  else input[send.camel] = value;
}

type Built = { tool: string; input: Record<string, unknown>; target: string | undefined };

function place(input: Record<string, unknown>, where: Place, key: string, value: unknown) {
  if (where === "top") input[key] = value;
  else input[where] = { ...((input[where] as Record<string, unknown>) ?? {}), [key]: value };
}

function calls(): Built[] {
  const built: Built[] = [];
  for (const send of SENDS)
    for (const text of ["On it.", "Done."]) {
      // A send that names no target at all.
      built.push({ tool: send.tool, input: { text }, target: undefined });
      const placements: [Place, number][][] = [];
      for (const a of PLACES)
        for (let i = 0; i < VALUES.length; i++) {
          placements.push([[a, i]]);
          for (const b of PLACES)
            if (PLACES.indexOf(b) > PLACES.indexOf(a))
              for (let j = 0; j < VALUES.length; j++)
                placements.push([
                  [a, i],
                  [b, j],
                ]);
        }
      for (const named of placements) {
        const input: Record<string, unknown> = { text };
        for (const [where, index] of named) {
          const value = VALUES[index]?.[0];
          if ("wrap" in send) place(input, where, send.wrap, { [send.field]: value });
          else place(input, where, send.field, value);
        }
        const ids = named.map(([, index]) => VALUES[index]?.[1]);
        const one = ids.every((id) => id !== undefined && id === ids[0]) ? ids[0] : undefined;
        built.push({
          tool: send.tool,
          input,
          target: one === undefined ? undefined : `${send.kind} ${one}`,
        });
      }
    }
  return built;
}

describe("what one yes to an X send covers", () => {
  it("shares a scope between two calls only for one target named one way, or the identical call", () => {
    const all = calls();
    const keys = all.map((call) => xSendScope(call.tool, call.input).key);
    let pairs = 0;
    const wrong: string[] = [];
    for (let a = 0; a < all.length; a++)
      for (let b = a; b < all.length; b++) {
        const one = all[a] as Built;
        const two = all[b] as Built;
        if (one.tool !== two.tool) continue;
        pairs++;
        if (keys[a] !== keys[b]) continue;
        const fine =
          one.target !== undefined
            ? one.target === two.target
            : two.target === undefined && JSON.stringify(one.input) === JSON.stringify(two.input);
        if (!fine && wrong.length < 5)
          wrong.push(
            `${one.tool} ${JSON.stringify(one.input)} ~ ${two.tool} ${JSON.stringify(two.input)}`,
          );
      }
    expect(wrong).toEqual([]);
    // Every call with one target named one way gets that target's scope.
    for (const [index, call] of all.entries())
      if (call.target !== undefined) expect(keys[index]).toBe(call.target);
    expect(all.length).toBe(3 * 2 * (1 + 4 * 13 + 6 * 13 * 13));
    const perTool = all.length / 3;
    expect(pairs).toBe((3 * perTool * (perTool + 1)) / 2);
  });

  it("covers a call only as itself when it also names its target where the scope does not read", () => {
    let tried = 0;
    const wrong: string[] = [];
    for (const send of SENDS)
      for (const where of PLACES)
        for (const [value] of VALUES)
          for (const unread of UNREAD)
            for (const [other] of VALUES) {
              const input: Record<string, unknown> = { text: "On it." };
              if ("wrap" in send) place(input, where, send.wrap, { [send.field]: value });
              else place(input, where, send.field, value);
              placeUnread(input, unread, send, other);
              tried++;
              const key = xSendScope(send.tool, input).key;
              if (key !== `exact ${JSON.stringify(input)}` && wrong.length < 5)
                wrong.push(`${send.tool} ${JSON.stringify(input)} -> ${key}`);
            }
    expect(wrong).toEqual([]);
    expect(tried).toBe(3 * 4 * 13 * 4 * 13);
  });
});
