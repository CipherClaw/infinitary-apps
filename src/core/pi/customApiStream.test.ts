import type { Model } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { describe, expect, it } from "vitest";
import { crewProblem, isProviderRefusal } from "../../shared/plainProblem";
import { CustomApiError } from "./customApiPolicy";
import { customApiStream } from "./customApiStream";

/**
 * Outside issue #1393: a custom connection's server refused every turn with
 * a 400, and the task read "The server could not complete the request." on
 * each try, so the crew never counted it as a refusal and retried the same
 * history every fifteen minutes with no end (docs/inbox.md, "Stuck at its
 * provider").
 */

const model = {
  id: "claude-opus-5-5",
  api: "anthropic-messages",
  provider: "firstmate-custom-synthetic",
  maxTokens: 16_000,
} as Model<"anthropic-messages">;

// The reason a binding gateway gave, which the transport keeps on the error.
const REASON =
  "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.";

async function failedTurnWords(error: CustomApiError): Promise<string | undefined> {
  const stream = customApiStream(async () => {
    throw error;
  })(model, normalizeContext({ messages: [] }), {});
  for await (const event of stream) if (event.type === "error") return event.error.errorMessage;
  return undefined;
}

describe("the words a custom connection's failed turn records", () => {
  it("names a refused request's 4xx, so the crew counts it as a refusal, and leaves its reason out", async () => {
    const words = await failedTurnWords(
      new CustomApiError("server", 400, undefined, undefined, REASON),
    );
    expect(words).toBe("The server refused the request (400).");
    expect(isProviderRefusal(words)).toBe(true);
    expect(crewProblem(words)).toBe("the provider refused the crewmate's request");
  });

  it("keeps a server failure, which waiting can pass, out of the refusals", async () => {
    const words = await failedTurnWords(new CustomApiError("server", 503));
    expect(words).toBe("The server could not complete the request.");
    expect(isProviderRefusal(words)).toBe(false);
  });
});
