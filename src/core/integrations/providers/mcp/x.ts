import type { IntegrationEffect } from "@shared/integrations";
import type { IntegrationScope } from "@shared/writeAsk";
import { actionName } from "./mcpActions";

/**
 * What the MCP binding knows of X's hosted MCP server (docs/integrations.md,
 * "X"), which it tells by the server's address: the few of X's 200 and more
 * tools a row offers, what each does to the world, what one yes to a send
 * covers, how an answer says the person's credits ran out, and who the
 * sign-in is.
 */

/**
 * The tools an X row offers, by the name X gives each, and what each does:
 * the smallest set the X plan settled - search posts, read a post
 * and its thread, read your mentions, look up a person and their posts,
 * and read your direct messages read; posting, replying and sending a
 * direct message send. X names its tools after its API's operations
 * (`searchPostsAll` in X's OpenAPI document), so the table keys each by
 * its name in lowercase words joined by underscores, which matches X's
 * name written either way. Every other tool X lists is left off the row
 * and cannot be called, whatever X marks it, so a tool X adds stays off
 * until the table names it.
 */
export const X_TOOL_EFFECTS: Readonly<Record<string, IntegrationEffect>> = {
  search_posts_all: "reads",
  get_posts_by_id: "reads",
  get_posts_by_ids: "reads",
  get_users_me: "reads",
  get_users_mentions: "reads",
  get_users_by_username: "reads",
  get_users_by_id: "reads",
  get_users_posts: "reads",
  get_direct_messages_events: "reads",
  get_direct_messages_events_by_conversation_id: "reads",
  get_direct_messages_events_by_participant_id: "reads",
  create_posts: "sends",
  create_direct_messages_by_conversation_id: "sends",
  create_direct_messages_by_participant_id: "sends",
};

/** The table's key for a tool X lists: its name in lowercase words joined by underscores. */
function tableKey(tool: string): string {
  return actionName(tool, new Set());
}

/** Whether an X row offers the tool X lists under this name. */
export function xOffers(tool: string): boolean {
  return Object.hasOwn(X_TOOL_EFFECTS, tableKey(tool));
}

/** What an offered X tool does; a tool the table does not name changes, though no row lists it. */
export function xEffect(tool: string): IntegrationEffect {
  const key = tableKey(tool);
  return (Object.hasOwn(X_TOOL_EFFECTS, key) && X_TOOL_EFFECTS[key]) || "changes";
}

/** The one tool whose answer names who signed in. */
export const X_WHO_TOOL = "get_users_me";

/** An X id: a post's, a person's, or a direct message conversation's (`123-456`). */
const X_ID = /^[0-9A-Za-z_-]{1,64}$/;

/**
 * Every value a call gives a field, at its top or one level down where a
 * tool takes its path or body as an object of its own, since the shape X's
 * tools take their input in is X's to choose and X may read any of them.
 */
function fieldsOf(input: Record<string, unknown>, name: string): unknown[] {
  const found = input[name] !== undefined ? [input[name]] : [];
  for (const part of ["path", "params", "body"]) {
    const inner = input[part];
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      const value = (inner as Record<string, unknown>)[name];
      if (value !== undefined) found.push(value);
    }
  }
  return found;
}

/** A field's name as X might read it, written in any case with or without underscores. */
const bare = (name: string): string => name.replace(/[_-]/g, "").toLowerCase();

/**
 * How many times a call names a field anywhere, at any depth and in any
 * spelling: more than `fieldsOf` read means X may read a target the scope
 * did not, so the call is covered only as itself.
 */
function namedTimes(value: unknown, name: string): number {
  if (!value || typeof value !== "object") return 0;
  if (Array.isArray(value)) return value.reduce<number>((n, item) => n + namedTimes(item, name), 0);
  let times = 0;
  for (const [key, inner] of Object.entries(value)) {
    if (bare(key) === bare(name)) times++;
    times += namedTimes(inner, name);
  }
  return times;
}

/** The one id every value names, or undefined when they name none, a bad one or two. */
function oneId(values: readonly unknown[]): string | undefined {
  const ids = values.map(idOf);
  const first = ids[0];
  return first !== undefined && ids.every((id) => id === first) ? first : undefined;
}

function idOf(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return typeof value === "string" && X_ID.test(value) ? value : undefined;
}

/** The one id a call names for a field, only when every place it names that field is one `fieldsOf` reads. */
function readAlone(input: unknown, fields: Record<string, unknown>, name: string) {
  const values = fieldsOf(fields, name);
  return namedTimes(input, name) === values.length ? oneId(values) : undefined;
}

function exactly(input: unknown, what: string): IntegrationScope {
  const exact = JSON.stringify(input ?? null);
  // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
  return { key: `exact ${exact}`, words: `exactly this call, ${what}` };
}

/**
 * What one yes to an X send covers (the X plan): a reply covers replies to
 * the post it answers, a direct message its conversation or the person it
 * goes to, and a new post or an edit only that exact call. A call naming its target
 * in two ways, anywhere `fieldsOf` does not read, or in a shape the table
 * does not know, is covered only as exactly that call, so a yes never stretches past what the captain read.
 */
export function xSendScope(tool: string, input: unknown): IntegrationScope {
  const fields =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const key = tableKey(tool);
  if (key === "create_posts") {
    // X's create_posts edits the post `edit_options.previous_post_id` names
    // instead of posting: its target is that post, never the reply's.
    if (namedTimes(input, "edit_options") + namedTimes(input, "previous_post_id") > 0) {
      const edits = fieldsOf(fields, "edit_options").map((edit) =>
        edit && typeof edit === "object" && !Array.isArray(edit)
          ? (edit as Record<string, unknown>).previous_post_id
          : undefined,
      );
      const edited =
        namedTimes(input, "previous_post_id") === edits.length ? oneId(edits) : undefined;
      // i18n-exempt: words of a scope, served to the crew, which stay English
      return exactly(input, edited ? `which edits the X post ${edited}` : "which edits a post");
    }
    const replies = fieldsOf(fields, "reply");
    // i18n-exempt: words of a scope, served to the crew, which stay English
    if (replies.length === 0) return exactly(input, "a new post");
    const targets = replies.flatMap((reply) =>
      reply && typeof reply === "object" && !Array.isArray(reply) && "in_reply_to_tweet_id" in reply
        ? [(reply as Record<string, unknown>).in_reply_to_tweet_id]
        : [undefined],
    );
    const read = targets.filter((target) => target !== undefined).length;
    const post = namedTimes(input, "in_reply_to_tweet_id") === read ? oneId(targets) : undefined;
    // i18n-exempt: words of a scope, served to the crew, which stay English
    if (!post) return exactly(input, "which names no post it replies to");
    // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
    return { key: `reply ${post}`, words: `replies to the X post ${post}` };
  }
  if (key === "create_direct_messages_by_conversation_id") {
    const conversation = readAlone(input, fields, "dm_conversation_id");
    // i18n-exempt: words of a scope, served to the crew, which stay English
    if (!conversation) return exactly(input, "which names no conversation");
    // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
    return {
      key: `conversation ${conversation}`,
      words: `direct messages in the X conversation ${conversation}`,
    };
  }
  if (key === "create_direct_messages_by_participant_id") {
    const person = readAlone(input, fields, "participant_id");
    // i18n-exempt: words of a scope, served to the crew, which stay English
    if (!person) return exactly(input, "which names no person");
    // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
    return { key: `person ${person}`, words: `direct messages to the X user ${person}` };
  }
  // i18n-exempt: words of a scope, served to the crew, which stay English
  return exactly(input, "which the X table does not scope");
}

/**
 * What the crew reads about an X row before its actions: how an X link
 * names a post, how to read a thread and mentions, X's own rules on
 * replies and direct messages, and that every action is the person's own
 * and costs their X credits.
 */
// i18n-exempt: words served to the crew, which stay English
export const X_ABOUT =
  "X, through the person's own X app: every action acts on X as the person who signed in, and every call spends their X credits. " +
  "A post link, https://x.com/<handle>/status/<id>, names the post's id. " +
  "Read a post with get_posts_by_id; read its thread with search_posts_all and the query conversation_id:<id>. " +
  "Read mentions with get_users_mentions and your own user id, which get_users_me answers. " +
  "Post with create_posts; a reply names reply.in_reply_to_tweet_id, and X takes a reply only to a post that mentions or quotes the person. " +
  "Send a direct message only to someone who wrote to the person first. " +
  "A yes to reply covers replies to that one post, a yes to a direct message covers that conversation or person, and a yes to a new post or an edit covers only that exact call.";

/**
 * Whether a tool's failed answer is X saying the person's credits ran out:
 * X's API answers 402 with the problem type `.../credits-depleted`, which X's
 * MCP server passes on in the tool's answer.
 */
export function creditsDepleted(text: string): boolean {
  return /credits-depleted/.test(text);
}

/** The @handle X's `get_users_me` answers, from its JSON; undefined for any other answer. */
export function handleOf(answer: string, structured?: unknown): string | undefined {
  const pick = (value: unknown): string | undefined => {
    if (!value || typeof value !== "object") return undefined;
    const data = (value as { data?: unknown }).data;
    const username =
      data && typeof data === "object" ? (data as { username?: unknown }).username : undefined;
    return typeof username === "string" && /^[A-Za-z0-9_]{1,50}$/.test(username)
      ? `@${username}`
      : undefined;
  };
  const from = pick(structured);
  if (from) return from;
  try {
    return pick(JSON.parse(answer));
  } catch {
    return undefined;
  }
}
