import { type StripPage, type StripRound, stripRounds } from "@shared/conversation";
import type { LastTurn } from "@shared/lastTurn";
import type { CallCaption } from "../call/callCaption";
import { LAST_TURN_CARD_ROW, LAST_TURN_ROUND } from "./promptGeometry";

/**
 * The strip above the message box (docs/composer.md "The last turn"), as
 * INF-6337's plan set it and the captain chose: the last two rounds at
 * rest, card rounds among them.
 */
export const STRIP_ROUNDS = 2;

/** What is being said on a call now, drawn as the newest round until the recorded one takes its place. */
export type CaptionRound = {
  key: string;
  id?: undefined;
  kind: "caption";
  you: string;
  mate: string;
};
export type ShownRound = StripRound | CaptionRound;

/** The rounds to draw, oldest first; while a card is up only the newest. */
export function shownStrip(
  state: { lastTurn: LastTurn | null; lastTurnSeq: number; stripPage: StripPage | null },
  cardUp: boolean,
  caption: CallCaption | null = null,
): ShownRound[] {
  const recorded = stripRounds({
    turn: state.lastTurn,
    seq: state.lastTurnSeq,
    page: state.stripPage,
    limit: STRIP_ROUNDS,
  });
  const strip: ShownRound[] = caption
    ? [
        ...recorded,
        {
          key: `call:${caption.key}`,
          kind: "caption" as const,
          you: caption.you,
          mate: caption.mate,
        },
      ].slice(-STRIP_ROUNDS)
    : recorded;
  return cardUp ? strip.slice(-1) : strip;
}

/** A press of a card's button, or a line under a crewmate's card, is one row; a message keeps its reply line. */
export function stripRoundHeight(round: ShownRound): number {
  return round.kind === "message" || round.kind === "caption"
    ? LAST_TURN_ROUND
    : LAST_TURN_CARD_ROW;
}
