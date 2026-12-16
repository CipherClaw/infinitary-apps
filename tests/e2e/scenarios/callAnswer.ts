import type { Scenario } from "../mockProvider";
import { latestServedTurn } from "../providerRequest";

/** What the captain asks the first mate for aloud. */
export const CALL_REQUEST = "Show me what the release review found";
export const CALL_ANSWER_REPLY = "It is on the card.";
export const CALL_ANSWER_TITLE = "The release review found one fault";

/**
 * A spoken request's answer (docs/live-voice.md, "Requests and results"):
 * the first mate's card is held until the journey lets it go
 * (`releaseThreadAnswer`), so the journey reads the call while the first
 * mate works and the call's next look at the card in front once it answers.
 */
export const callAnswer: Scenario = () => (request) => {
  if (!request.isFirstmate || !request.wantsStream) return undefined;
  const turn = latestServedTurn(request.body);
  const asked = turn?.segments.some(
    (segment) => segment.kind === "user" && segment.body.includes(CALL_REQUEST),
  );
  if (!asked) return undefined;
  if (request.hasToolResults) return { text: CALL_ANSWER_REPLY };
  return {
    threadHeld: [
      {
        name: "emit_card",
        args: {
          title: CALL_ANSWER_TITLE,
          body: "<p>The sign-in page forgets a person who leaves it open. The fix is ready.</p>",
          answering: true,
        },
      },
    ],
  };
};
