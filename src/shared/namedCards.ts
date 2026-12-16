import type { Card, PastCard } from "./cards";
import { hereAs, hereAt } from "./deviceNames";

/**
 * The cards the first mate's computer wrote itself, as a screen other than
 * its own shows them (docs/view.md, "The first mate's own words"): a window
 * on a computer that controls it, and a phone, whose cards and pushes the
 * first mate's computer names before it sends them. Each this computer in
 * their words names that computer by `name`, in any catalog language
 * (`hereAt`).
 */

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * A card the first mate's computer wrote itself, named: its title and body.
 * The body is markup, so the name goes in escaped, and the change bars'
 * marks (`changes.marks`) move with the words before them. A card someone
 * else wrote, and anything that is not a card, stays.
 */
export function namedCard(card: unknown, name: () => string): unknown {
  if (!card || typeof card !== "object" || (card as { author?: unknown }).author !== "host")
    return card;
  const shown = card as Card | PastCard;
  const words = name();
  const body = hereAt(
    shown.body,
    words.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char),
  );
  const changes = "changes" in shown ? shown.changes : undefined;
  return {
    ...shown,
    title: hereAs(shown.title, words),
    body: body.text,
    ...(changes ? { changes: { ...changes, marks: changes.marks.map(body.at) } } : {}),
  };
}

/** The cards a snapshot holds (`inf:cards:list`, the `inf:cards` push), each named as `namedCard`. */
export function namedCards(cards: unknown, name: () => string): unknown {
  return Array.isArray(cards) ? cards.map((card) => namedCard(card, name)) : cards;
}
