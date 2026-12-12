import { describe, expect, it } from "vitest";
import { addressMatches, entryWords, loaderSettings } from "./mcpPolicy";

/**
 * A `serverUrl` pattern (docs/managed-policy.md, "MCP servers", as Claude
 * Code's managed settings match one): the whole address as saved, each `*`
 * standing for any run of characters, slashes and dots included, and every
 * other character only itself.
 */
describe("a serverUrl pattern, and a denied tool's name pattern", () => {
  it.each([
    ["https://mcp.notion.com/*", "https://mcp.notion.com/mcp", true],
    ["https://mcp.notion.com/*", "https://mcp.notion.com.evil.example/mcp", false],
    ["https://*.googleapis.com/*", "https://gmailmcp.googleapis.com/mcp/v1", true],
    ["https://*.googleapis.com/*", "https://googleapis.com/mcp/v1", false],
    ["https://mcp.slack.com/mcp", "https://mcp.slack.com/mcp", true],
    ["https://mcp.slack.com/mcp", "https://mcp.slack.com/mcp/", false],
    ["http://localhost:*/mcp", "http://localhost:3000/mcp", true],
    // A prefix and a suffix that overlap in the address match only once each.
    ["https://a*a", "https://a", false],
    ["https://a*a", "https://aa", true],
    ["*", "stdio:anything", true],
    // A deniedMcpTools tool is matched the same way, against the tool's whole name.
    ["delete_*", "delete_project", true],
    ["delete_*", "undelete_project", false],
  ])("%s against %s is %s", (pattern, address, matches) => {
    expect(addressMatches(pattern, address)).toBe(matches);
  });
});

/**
 * How an entry reads in Settings and in a refusal (docs/managed-policy.md,
 * "MCP servers"): its address pattern, or its command with a word holding a
 * space or a quote written as JSON text, then a denied entry's tools.
 */
describe("an entry in words", () => {
  it.each([
    ['{"serverUrl":"https://mcp.notion.com/*"}', "https://mcp.notion.com/*"],
    [
      '{"serverCommand":["node","/Users/a b/notes server.js","--dir","/tmp/notes"]}',
      'node "/Users/a b/notes server.js" --dir /tmp/notes',
    ],
    [
      '{"serverUrl":"https://mcp.acme.com/*","tools":["archive_page","delete_*"]}',
      "https://mcp.acme.com/*: archive_page, delete_*",
    ],
  ])("%s reads %s", (text, words) => {
    expect(entryWords(text)).toBe(words);
  });
});

/**
 * The settings a program line may not make under an allowlist
 * (docs/managed-policy.md, "MCP servers"): PATH, and those that change what
 * the program loads or where its package manager fetches it, in any case.
 */
describe("a program line's settings under an allowlist", () => {
  it("refuses those that change what the program loads, and only those", () => {
    expect(
      loaderSettings([
        "npm_config_registry",
        "NODE_PATH",
        "PIP_INDEX_URL",
        "UV_INDEX_URL",
        "_JAVA_OPTIONS",
        "Path",
        "NOTES_COLOR",
        "HOME",
        "NODE_ENV",
      ]),
    ).toEqual([
      "npm_config_registry",
      "NODE_PATH",
      "PIP_INDEX_URL",
      "UV_INDEX_URL",
      "_JAVA_OPTIONS",
      "Path",
    ]);
  });
});
