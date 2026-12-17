import { hideKeys, KEY_HIDDEN } from "../keyFormats";
import type { BrowserNode } from "./outline";

/**
 * Words shaped like a key, which a signed-in task browser keeps from its
 * crewmate beside the known formats (docs/task-browser.md, "A signed-in
 * page"): a site may show a key it just made for the captain, such as a
 * developer console's new app keys, as plain text in no issuer's format.
 *
 * Only the words a page shows are judged here - text, names, values,
 * titles, a dialog's message. The addresses the browser reports, the
 * page's own and a link's, keep their own rule (bare, and a known format
 * hidden): they name pages the crewmate moves between and reports.
 *
 * A shape is a floor, never a claim: it tells no key from an identifier
 * shaped like one, so an id may read hidden, and a key that reads like
 * words, or sits under no label, may still read.
 */

/** A run a key is written in: letters, digits, and base64's, a URL encoding's and a token's own punctuation; never starting or ending with a full stop. */
const RUN = /[A-Za-z0-9+/=_%~-](?:[A-Za-z0-9+/=_%.~-]*[A-Za-z0-9+/=_%~-])?/g;

/** An address written in the page's words: each piece between its slashes and query marks is judged alone. */
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]*/gi;
const ADDRESS_PIECE = /[^/?#&=]+/g;

/** Words that name a key, so a shorter run just after them is judged as one (`LABELLED_MIN`). */
const KEY_LABEL = /\b(?:keys?|secrets?|tokens?|passwords?|passcodes?|credentials?|bearer)\b/i;

/** Three small letters or more, after a capital or not: what names and file names are made of and random runs rarely hold. */
const WORD = /[A-Z]?[a-z]{3,}/g;

/** A run ending in a file's extension is a file's name. */
const FILE_NAME = /\.[A-Za-z][A-Za-z0-9]{0,4}$/;

const HEX = /^[0-9A-Fa-f-]+$/;

/**
 * The shortest run judged anywhere on the page, and the shortest just
 * after a key's label. A run under 20 characters anywhere is too often a
 * name or a code; a site labels the keys it shows, so 16 holds a 16-character
 * key there, such as a two-step setup key.
 */
const SHAPE_MIN = 20;
const LABELLED_MIN = 16;

/**
 * At or above this share of a run's letters in words, it reads as names
 * joined together (`getElementsByTagName2`, `deploy-bot-2024-production`):
 * about one made-up 20-character key in a hundred reaches it. Just after
 * a key's label, where a key is likelier, only a run nearly all words
 * reads, such as a token's own name: about one key in three thousand.
 */
const WORDY = 0.7;
const LABELLED_WORDY = 0.9;

function wordShare(run: string): number {
  const letters = run.replace(/[^A-Za-z]/g, "").length;
  if (letters === 0) return 0;
  let inWords = 0;
  for (const word of run.matchAll(WORD)) inWords += word[0].length;
  return inWords / letters;
}

/**
 * Whether a run reads as a key: anywhere, 20 characters or more mixing
 * capitals and small letters, few of them in words, and no file's name;
 * just after a key's label, 16 or more mixing letters with digits or
 * capitals with small letters the same way, or any hexadecimal run with
 * a digit and a letter.
 */
export function keyShaped(run: string, labelled = false): boolean {
  if (FILE_NAME.test(run)) return false;
  const upper = /[A-Z]/.test(run);
  const lower = /[a-z]/.test(run);
  const digit = /[0-9]/.test(run);
  if (labelled && run.length >= LABELLED_MIN) {
    if (HEX.test(run) && digit && (upper || lower)) return true;
    if ((digit && (upper || lower)) || (upper && lower)) return wordShare(run) < LABELLED_WORDY;
    return false;
  }
  return run.length >= SHAPE_MIN && upper && lower && wordShare(run) < WORDY;
}

/** Whether words name a key, as `API Key Secret` or `Bearer Token` do. */
export function namesKey(text: string): boolean {
  return KEY_LABEL.test(text);
}

function hideRuns(text: string, labelled: boolean): string {
  return text.replace(RUN, (run) => (keyShaped(run, labelled) ? KEY_HIDDEN : run));
}

/**
 * Words a page shows, as a signed-in browser's crewmate reads them: a key
 * in a known format, and a run shaped like a key, read as `[key hidden]`
 * in place, so the rest of the line still reads. `labelled` when the words
 * come just after a key's label; words that name a key judge their own
 * runs as labelled too, as in `API key: ...`.
 */
export function hidePageKeys(text: string, labelled = false): string {
  const near = labelled || namesKey(text);
  const known = hideKeys(text);
  let out = "";
  let at = 0;
  for (const address of known.matchAll(ADDRESS)) {
    out += hideRuns(known.slice(at, address.index), near);
    out += address[0].replace(ADDRESS_PIECE, (piece) => hideRuns(piece, near));
    at = address.index + address[0].length;
  }
  return out + hideRuns(known.slice(at), near);
}

/** How many pieces of text read before a node may hold its label: the label, and a button such as Copy between them. */
const LABEL_REACH = 2;

/**
 * The nodes whose words come just after a key's label, in the page's
 * reading order: a node read while one of the last two pieces of text
 * names a key, and what a piece of text holds inside it. A container
 * passes nothing down, so a label reaches only what follows it closely.
 */
export function labelledNodes(nodes: readonly BrowserNode[]): Set<string> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Set(nodes.flatMap((node) => node.childIds));
  const labelled = new Set<string>();
  const seen = new Set<string>();
  const recent: string[] = [];
  const visit = (id: string, inherited: boolean): void => {
    const node = byId.get(id);
    if (!node || seen.has(id)) return;
    seen.add(id);
    const near = inherited || recent.some(namesKey);
    if (near) labelled.add(id);
    const text = node.role === "StaticText";
    for (const child of node.childIds) visit(child, text && near);
    if (text && node.name.trim()) {
      recent.push(node.name);
      if (recent.length > LABEL_REACH) recent.shift();
    }
  };
  for (const node of nodes) if (!children.has(node.id)) visit(node.id, false);
  return labelled;
}
