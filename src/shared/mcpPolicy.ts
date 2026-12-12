import { z } from "zod";

/**
 * The administrator's MCP server limits (docs/managed-policy.md, "MCP
 * servers"): `allowedMcpServers`, the servers that may run, and
 * `deniedMcpTools`, tools no crewmate or first mate may call, in the entry
 * shapes Claude Code's managed settings use. An entry names a server by
 * `serverUrl`, a pattern where `*` stands for any run of characters, matched
 * against the whole address as it was saved, or by `serverCommand`, the
 * program and its arguments, matched exactly against the program line with
 * the NAME=value settings before it left out.
 *
 * A source holds an entry as an object where it can (a JSON file, a Mac
 * profile's dictionary) or as the same object written as JSON text (any
 * source, the registry's only way). The reader turns either into one
 * canonical text (`policyEntryText`), so the same entry written two ways is
 * one item; that text is what a report carries and the merge compares.
 */

const serverUrl = z.string().trim().min(1);
const serverCommand = z.array(z.string()).min(1);
const tools = z.array(z.string().trim().min(1)).min(1);

/** An `allowedMcpServers` entry: one server, by its address pattern or its command. */
export const mcpServerEntrySchema = z.union([
  z.strictObject({ serverUrl }),
  z.strictObject({ serverCommand }),
]);
export type McpServerEntry = z.infer<typeof mcpServerEntrySchema>;

/** A `deniedMcpTools` entry: the tools denied on the servers it names. */
export const mcpToolsEntrySchema = z.union([
  z.strictObject({ serverUrl, tools }),
  z.strictObject({ serverCommand, tools }),
]);
export type McpToolsEntry = z.infer<typeof mcpToolsEntrySchema>;

/**
 * An entry's one text: its fields in a fixed order (`serverUrl` or
 * `serverCommand`, then `tools`, sorted, each once) and every other field as
 * written after them, so an entry a later version knows and this one does
 * not still reads as one item, listed and applied nowhere. A string item is
 * read as JSON text first; one that is not an object stays as written. Null
 * for an item that is neither a string nor an object, which makes its
 * source unreadable, as any list item that is not a string does.
 */
export function policyEntryText(item: unknown): string | null {
  let value = item;
  if (typeof item === "string") {
    try {
      value = JSON.parse(item);
    } catch {
      return item;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) return item;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const {
    serverUrl: url,
    serverCommand: command,
    tools: named,
    ...rest
  } = value as Record<string, unknown>;
  const ordered: Record<string, unknown> = {};
  if (url !== undefined) ordered.serverUrl = typeof url === "string" ? url.trim() : url;
  if (command !== undefined) ordered.serverCommand = command;
  if (named !== undefined)
    ordered.tools =
      Array.isArray(named) && named.every((tool) => typeof tool === "string")
        ? [...new Set(named.map((tool) => tool.trim()))].sort()
        : named;
  for (const key of Object.keys(rest).sort()) ordered[key] = rest[key];
  return JSON.stringify(ordered);
}

function parsedAs<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success && policyEntryText(text) === text ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The canonical text of an `allowedMcpServers` entry this version applies. */
export const mcpServerItemSchema = z
  .string()
  .refine((text) => parsedAs(mcpServerEntrySchema, text) !== null);
/** The canonical text of a `deniedMcpTools` entry this version applies. */
export const mcpToolsItemSchema = z
  .string()
  .refine((text) => parsedAs(mcpToolsEntrySchema, text) !== null);

export const serverEntryOf = (text: string): McpServerEntry | null =>
  parsedAs(mcpServerEntrySchema, text);
export const toolsEntryOf = (text: string): McpToolsEntry | null =>
  parsedAs(mcpToolsEntrySchema, text);

/**
 * What a server is matched by: the address it was saved at, or the program
 * and arguments its line runs, settings left out. Google's services are
 * addresses too.
 */
export type McpServerFacts = { url: string } | { command: readonly string[] };

/** Whether `address` is the whole of `pattern`, each `*` standing for any run of characters. */
export function addressMatches(pattern: string, address: string): boolean {
  const parts = pattern.split("*");
  if (parts.length === 1) return pattern === address;
  const first = parts[0] as string;
  const last = parts[parts.length - 1] as string;
  if (!address.startsWith(first)) return false;
  if (address.length < first.length + last.length || !address.endsWith(last)) return false;
  let at = first.length;
  const end = address.length - last.length;
  for (const part of parts.slice(1, -1)) {
    const found = address.indexOf(part, at);
    if (found < 0 || found + part.length > end) return false;
    at = found + part.length;
  }
  return true;
}

function entryNames(entry: McpServerEntry | McpToolsEntry, server: McpServerFacts): boolean {
  if ("serverUrl" in entry) return "url" in server && addressMatches(entry.serverUrl, server.url);
  return (
    "command" in server &&
    entry.serverCommand.length === server.command.length &&
    entry.serverCommand.every((word, index) => word === server.command[index])
  );
}

/**
 * Whether a server may run: with no list there is no limit, and otherwise
 * each source's list must hold an entry that names it, so an empty list -
 * or an unreadable source, which counts as one - allows none.
 */
export function serverAllowed(
  lists: readonly (readonly string[])[] | null,
  server: McpServerFacts,
) {
  if (lists === null) return true;
  return lists.every((list) =>
    list.some((text) => {
      const entry = serverEntryOf(text);
      return entry !== null && entryNames(entry, server);
    }),
  );
}

/**
 * Whether some entry naming this server denies `tool`: each of an entry's
 * tools is a pattern like a `serverUrl`, so `delete_*` denies every tool
 * whose name starts with `delete_`.
 */
export function toolDenied(
  denied: readonly string[],
  server: McpServerFacts,
  tool: string,
): boolean {
  return denied.some((text) => {
    const entry = toolsEntryOf(text);
    return (
      entry !== null &&
      entryNames(entry, server) &&
      entry.tools.some((pattern) => addressMatches(pattern, tool))
    );
  });
}

/** An entry as a person reads it in Settings and in a refusal: its address pattern or its command. */
export function entryWords(text: string): string {
  const tools = toolsEntryOf(text)?.tools;
  const entry = serverEntryOf(text) ?? toolsEntryOf(text);
  if (!entry) return text;
  const server =
    "serverUrl" in entry
      ? entry.serverUrl
      : entry.serverCommand
          .map((word) => (/^[^\s'"\\]+$/.test(word) ? word : JSON.stringify(word)))
          .join(" ");
  return tools ? `${server}: ${tools.join(", ")}` : server;
}

/**
 * Every server entry the lists hold, each once, in words. A server must be
 * on every list, so this names what each list offers, not what all allow.
 */
export function allowedWords(lists: readonly (readonly string[])[]): string[] {
  return [...new Set(lists.flat().map(entryWords))];
}

/**
 * The settings a program line may not make while any allowlist holds: those
 * that choose which program runs (PATH), load other code into the program it
 * names, or choose where its package manager fetches it from, so a line that
 * matches an entry runs only that program's own code.
 */
const LOADER_SETTINGS = new Set([
  "PATH",
  "NODE_OPTIONS",
  "NODE_PATH",
  "PYTHONPATH",
  "PYTHONHOME",
  "PYTHONSTARTUP",
  "RUBYOPT",
  "RUBYLIB",
  "PERL5OPT",
  "PERL5LIB",
  "PERLLIB",
  "JAVA_TOOL_OPTIONS",
  "_JAVA_OPTIONS",
  "JDK_JAVA_OPTIONS",
  "CLASSPATH",
]);
const LOADER_PREFIXES = ["LD_", "DYLD_", "NPM_CONFIG_", "PIP_", "UV_"];

/** The names among a line's settings an allowlist refuses; Windows reads names in any case. */
export function loaderSettings(names: Iterable<string>): string[] {
  return [...names].filter((name) => {
    const upper = name.toUpperCase();
    return LOADER_SETTINGS.has(upper) || LOADER_PREFIXES.some((prefix) => upper.startsWith(prefix));
  });
}

/** The two keys as a binding reads them: the allowlists apart, and every tool denied. */
export type McpPolicy = {
  allowedMcpServers: readonly (readonly string[])[] | null;
  deniedMcpTools: readonly string[];
};
export const NO_MCP_POLICY: McpPolicy = { allowedMcpServers: null, deniedMcpTools: [] };
