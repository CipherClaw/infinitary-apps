/**
 * Which of the captain's words a hand-off is about (docs/live-voice.md,
 * "GPT-Live"). GPT-Live marks the moment it needs work and says nothing of
 * what was asked, so the request is read from the transcript of both sides:
 * the captain's newest words up to that moment that no earlier request took.
 * No word is ever in two requests.
 */

export type Speaker = "captain" | "voice";

type Turn = { who: Speaker; text: string; start: number; end: number; taken: boolean };

/** Words of one speaker closer than this are one turn, even with the other's words between them. */
const SAME_TURN_MS = 1_000;

/** The captain stops no longer than this in the middle of one request. */
export const MID_REQUEST_MS = 2_000;

/** A voice turn this short, such as "mm-hmm" or "got it", never splits what the captain was saying. */
const LISTENING_WORDS = 3;

export class HeardTurns {
  private readonly turns: Turn[] = [];

  /** A piece of the transcript, at its place on the session's own timeline. */
  add(who: Speaker, text: string, start: number, end: number): void {
    const last = this.turns.findLast((turn) => turn.who === who);
    if (last && !last.taken && start - last.end < SAME_TURN_MS) {
      last.text += text;
      last.end = Math.max(last.end, end);
      return;
    }
    const turn: Turn = { who, text, start, end, taken: false };
    const after = this.turns.findLastIndex((other) => other.start <= start);
    this.turns.splice(after + 1, 0, turn);
  }

  /** The newest moment on the timeline any words reach. */
  get end(): number {
    return this.turns.reduce((latest, turn) => Math.max(latest, turn.end), 0);
  }

  /** Whether the captain said anything up to this moment that no request has taken. */
  waiting(offset: number): boolean {
    return this.request(offset).length > 0;
  }

  /** The captain's request at this moment, taken so no later one repeats it; nothing when there is none. */
  take(offset: number): string | undefined {
    const turns = this.request(offset);
    for (const turn of turns) turn.taken = true;
    const words = turns.map((turn) => turn.text.trim()).join(" ");
    return words || undefined;
  }

  /**
   * The turns a request is made of, oldest first: back from the moment, past
   * what the voice said since, and on through a listening sound the captain
   * spoke on after or a question they were answering, to the last thing the
   * voice told them.
   */
  private request(offset: number): Turn[] {
    const found: Turn[] = [];
    let sound = false;
    for (const turn of this.turns.toReversed()) {
      if (turn.start > offset) continue;
      if (turn.who === "captain") {
        if (turn.taken) break;
        const next = found[0];
        if (next && sound && next.start - turn.end > MID_REQUEST_MS) break;
        sound = false;
        if (turn.text.trim()) found.unshift(turn);
      } else if (found.length > 0 && !asks(turn.text)) {
        if (turn.text.trim().split(/\s+/).length > LISTENING_WORDS) break;
        sound = true;
      }
    }
    return found;
  }
}

/** Whether the voice asked something, so the captain's next words belong with what they said before. */
function asks(text: string): boolean {
  return /[?？؟]$/.test(text.trim());
}
