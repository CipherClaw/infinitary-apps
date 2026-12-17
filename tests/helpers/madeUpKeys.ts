/**
 * Made-up keys for the task browser's key tests (docs/task-browser.md, "A
 * signed-in page"), drawn from a fixed seed so every run reads the same
 * ones and no file holds a key whole. None was ever issued by anyone.
 */

const LETTERS_AND_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export const HEX_DIGITS = "0123456789abcdef";

/** A seeded run of characters from `alphabet` (mulberry32): the same seed always draws the same keys. */
export function madeUpKeys(seed: number): (length: number, alphabet?: string) => string {
  let state = seed | 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  return (length, alphabet = LETTERS_AND_DIGITS) =>
    Array.from({ length }, () => alphabet[Math.floor(next() * alphabet.length)]).join("");
}

/**
 * The keys a developer console shows once when an app is made, in the
 * shapes X's console uses: a 25-character consumer key, a 50-character
 * secret, a URL-encoded bearer token led by a run of A's, and beside them
 * a 32-digit hexadecimal webhook secret.
 */
export function consoleKeys(seed: number): {
  consumerKey: string;
  consumerSecret: string;
  bearerToken: string;
  webhookSecret: string;
} {
  const draw = madeUpKeys(seed);
  return {
    consumerKey: draw(25),
    consumerSecret: draw(50),
    bearerToken: `${"A".repeat(21)}${draw(10)}${"A".repeat(7)}${draw(18)}%2B${draw(14)}%3D${draw(40)}`,
    webhookSecret: draw(32, HEX_DIGITS),
  };
}
