import { NOTICE_ACCEPTED } from "@shared/integrations";
import { NO_MCP_POLICY, policyEntryText } from "@shared/mcpPolicy";
import { afterEach, describe, expect, it } from "vitest";
import {
  type GoogleWorld,
  googleWorld,
  probeArrived,
} from "../../../../../tests/helpers/googleWorld";
import { allowIntegrationReads } from "../../../../../tests/helpers/integrationApprovals";
import { serverBlockedWords, toolDeniedWords } from "../../heldWords";

/**
 * Google's services are MCP servers to the administrator's
 * `allowedMcpServers` and `deniedMcpTools` (docs/managed-policy.md, "MCP
 * servers"): each request an action makes, its tool list read first
 * included, is held to them as it is sent,
 * matched by the service's MCP address, and a refused one never reaches
 * Google. Google is the stand-in (`tests/helpers/googleStandIn.ts`).
 */

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

async function signedIn(): Promise<GoogleWorld> {
  const world = await googleWorld(cleanup);
  await world.integrations.signIn("google", NOTICE_ACCEPTED);
  allowIntegrationReads(world.integrations);
  await probeArrived(world);
  return world;
}

const entry = (value: object) => policyEntryText(value) as string;
const search = (world: GoogleWorld) =>
  world.integrations
    .forTask("task-1")
    .call("Google", "search_mail", { max: 1 }, undefined, "To find the invoice.");

describe("Google's services under the administrator's MCP policy", () => {
  it("refuses a service the allowlist leaves out, before Google hears the request", async () => {
    const world = await signedIn();
    const calendar = world.setup.endpoints.calendarMcp;
    world.policy.mcp = { ...NO_MCP_POLICY, allowedMcpServers: [[entry({ serverUrl: calendar })]] };
    const before = world.google.calls().length;
    expect(await search(world)).toEqual({ text: serverBlockedWords("Gmail"), refused: "refused" });
    expect(world.google.calls()).toHaveLength(before);

    const gmail = world.setup.endpoints.gmailMcp;
    world.policy.mcp = { ...NO_MCP_POLICY, allowedMcpServers: [[entry({ serverUrl: gmail })]] };
    expect((await search(world)).refused).toBeUndefined();
  });

  it("refuses a send to a service the allowlist leaves out before reading its tool list", async () => {
    const world = await signedIn();
    const calendar = world.setup.endpoints.calendarMcp;
    world.policy.mcp = { ...NO_MCP_POLICY, allowedMcpServers: [[entry({ serverUrl: calendar })]] };
    const before = world.google.seen.filter((seen) => seen.service === "gmail").length;
    // The binding's call, as it runs once the captain said yes to the send.
    const id = world.integrations.view().integrations[0]?.id ?? "";
    const sent = await world.binding.call(
      id,
      "send_message",
      { to: ["lena@example.com"], subject: "Invoice", body: "Paid today." },
      { kind: "task", taskId: "task-1" },
    );
    expect(sent).toMatchObject({ text: serverBlockedWords("Gmail"), refused: "refused" });
    expect(world.google.seen.filter((seen) => seen.service === "gmail")).toHaveLength(before);
  });

  it("refuses a tool the policy denies on that service, by the tool's own name", async () => {
    const world = await signedIn();
    world.policy.mcp = {
      ...NO_MCP_POLICY,
      deniedMcpTools: [
        entry({ serverUrl: world.setup.endpoints.gmailMcp, tools: ["search_threads"] }),
      ],
    };
    const before = world.google.calls().length;
    expect(await search(world)).toEqual({
      text: toolDeniedWords("Gmail", "search_threads"),
      refused: "refused",
    });
    expect(world.google.calls()).toHaveLength(before);
  });
});
