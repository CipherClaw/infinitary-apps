import { namedCard, namedCards } from "@shared/namedCards";

/**
 * The cards a phone reads, with each card the first mate's computer wrote
 * itself naming that computer where its words say this computer, as a
 * window on another computer names them (`namedCards`, docs/view.md, "The
 * first mate's own words"): a phone is never this computer. A computer's
 * own window and a paired window are sent the cards as written.
 */
const PHONE_NAMED_CARD = new Set(["inf:cards:show", "inf:cards:past", "inf:cards:show-past"]);

export function phoneNamed(
  client: { phone?: boolean },
  channel: string,
  value: unknown,
  name: string | undefined,
): unknown {
  if (!client.phone || name === undefined) return value;
  if (channel === "inf:cards" || channel === "inf:cards:list") return namedCards(value, () => name);
  return PHONE_NAMED_CARD.has(channel) ? namedCard(value, () => name) : value;
}

/** A pushed frame as `phoneNamed` sends it to a phone. */
export function phoneNamedPush(
  client: { phone?: boolean },
  channel: string,
  text: string,
  name: string | undefined,
): string {
  if (
    !client.phone ||
    name === undefined ||
    (channel !== "inf:cards" && !PHONE_NAMED_CARD.has(channel))
  )
    return text;
  const frame = JSON.parse(text) as { payload: unknown };
  return JSON.stringify({ ...frame, payload: phoneNamed(client, channel, frame.payload, name) });
}
