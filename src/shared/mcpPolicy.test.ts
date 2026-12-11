import { describe, expect, it } from "vitest";
import { addressMatches } from "./mcpPolicy";

/**
 * A `serverUrl` pattern (docs/managed-policy.md, "MCP servers", as Claude
 * Code's managed settings match one): the whole address as saved, each `*`
 * standing for any run of characters, slashes and dots included, and every
 * other character only itself.
 */
describe("a serverUrl pattern", () => {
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
  ])("%s against %s is %s", (pattern, address, matches) => {
    expect(addressMatches(pattern, address)).toBe(matches);
  });
});
