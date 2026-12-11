import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { entryWords, type McpPolicy, NO_MCP_POLICY, policyEntryText } from "@shared/mcpPolicy";
import type { IntegrationAsk } from "@shared/writeAsk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STAND_IN } from "../../../../../tests/helpers/mcpIntegrationHome";
import { SAMPLE_NOTES, serveNotesHttp } from "../../../../../tests/helpers/mcpStandIn";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { hostEnv } from "../../../hostEnv";
import { atUtilityQos } from "../../../utilityQos";
import type { IntegrationCaller } from "../../binding";
import { serverBlockedWords, toolDeniedWords } from "../../heldWords";
import { IntegrationsService } from "../../service";
import { IntegrationSettingsStore } from "../../store";
import { mcpIntegration } from "./mcpIntegration";

/**
 * The administrator's `allowedMcpServers` and `deniedMcpTools`
 * (docs/managed-policy.md, "MCP servers"; the approved enterprise controls
 * plan's part "policy-mcp-allowlist"): a server the allowlist does not name
 * is refused as it is added, and one saved earlier "keeps its keys and
 * sign-in, shows Blocked by your organization, and offers Remove", starting
 * nothing; a denied tool is marked and refused at the service and the
 * binding; and a task's calls follow that task's policy. The server is the
 * notes stand-in over HTTP on 127.0.0.1, written under a name a stand-in
 * resolver answers, so every request it reaches is counted.
 */

vi.setConfig({ testTimeout: 15_000 });

vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const firstmate = { kind: "firstmate" } as const;
const task = { kind: "task", taskId: "task-1" } as const;
const opened: { close: () => Promise<unknown> }[] = [];

afterEach(async () => {
  for (const one of opened.splice(0)) await one.close();
});

const allowing = (...entries: object[]): McpPolicy["allowedMcpServers"] => [
  entries.map((entry) => policyEntryText(entry) as string),
];
const denying = (...entries: object[]): string[] =>
  entries.map((entry) => policyEntryText(entry) as string);

async function policySetup() {
  const http = await serveNotesHttp("modern");
  const port = new URL(http.url).port;
  // The home's policy, and a task's where it differs (its computer's own).
  let home: McpPolicy = NO_MCP_POLICY;
  let forTask: McpPolicy | undefined;
  const policy = (caller?: IntegrationCaller) =>
    caller?.kind === "task" && forTask ? forTask : home;
  let reached = 0;
  const binding = mcpIntegration({
    root: scratchDir("mcp-server-policy"),
    env: () => hostEnv(),
    belowUi: (file, args) => atUtilityQos(file, args),
    cwd: () => process.cwd(),
    version: "0.0.0-test",
    changed: () => service.changed(),
    resolve: async (hostname) => {
      if (hostname !== "notes.box.test") throw new Error(`no answer for ${hostname}`);
      reached += 1;
      return ["127.0.0.1"];
    },
    mcpPolicy: policy,
  });
  const kept: IntegrationAsk[] = [];
  const service = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(scratchDir("mcp-server-policy-settings")),
    mcpPolicy: policy,
    asks: {
      keep: () => undefined,
      take: () => ({ refused: "not taken here" }),
      record: () => undefined,
      keepForFirstmate: (ask) => {
        kept.push(ask);
        return `integration-ask-${ask.id}`;
      },
    },
  });
  opened.push({
    close: async () => {
      await binding.close?.();
      await http.close();
    },
  });
  const { add, editRuns } = binding;
  if (!add || !editRuns) throw new Error("the MCP binding adds and edits servers from Settings");
  return {
    binding,
    service,
    add,
    editRuns,
    kept,
    runs: `http://notes.box.test:${port}/mcp`,
    notes: () => http.book.notes,
    setHome: async (next: McpPolicy) => {
      home = next;
      await binding.policyChanged();
    },
    setTask: (next: McpPolicy) => {
      forTask = next;
    },
    reached: () => reached,
  };
}

describe("an MCP server the administrator's allowlist leaves out", () => {
  it("is refused as it is added, naming what the policy allows, and nothing is saved", async () => {
    const setup = await policySetup();
    await setup.setHome({
      ...NO_MCP_POLICY,
      allowedMcpServers: allowing({ serverUrl: "https://mcp.example.com/*" }),
    });
    await expect(setup.add({ name: "Notes", runs: setup.runs })).rejects.toThrow(
      m.integrationsMcpPolicyOnly({ servers: "https://mcp.example.com/*" }),
    );
    await setup.setHome({ ...NO_MCP_POLICY, allowedMcpServers: [[]] });
    await expect(setup.add({ name: "Notes", runs: setup.runs })).rejects.toThrow(
      m.integrationsMcpPolicyNone(),
    );
    expect(setup.reached()).toBe(0);
    expect(setup.binding.connections()).toEqual([]);
  });

  it("stays listed as blocked, starts nothing, and runs again once allowed", async () => {
    const setup = await policySetup();
    const id = await setup.add({ name: "Notes", runs: setup.runs });
    expect(setup.binding.connections()[0]).not.toHaveProperty("blocked");

    await setup.setHome({
      ...NO_MCP_POLICY,
      allowedMcpServers: allowing({ serverUrl: "https://mcp.example.com/*" }),
    });
    expect(setup.binding.connections()).toMatchObject([{ id, blocked: true }]);
    expect(setup.service.view().integrations).toMatchObject([{ id, blocked: true }]);
    const sent = setup.reached();
    expect(await setup.binding.call(id, "list_notes", {}, firstmate)).toEqual({
      text: serverBlockedWords("Notes"),
      refused: "refused",
    });
    expect(await setup.service.call(firstmate, "Notes", "list_notes", {})).toEqual({
      text: serverBlockedWords("Notes"),
      refused: "refused",
    });
    await setup.binding.check(id);
    expect(setup.reached()).toBe(sent);
    // The crew reads why before any call.
    expect(setup.service.rosterLine()).toContain(
      "blocked by the administrator's policy, which does not allow this MCP server",
    );
    expect(setup.service.show("Notes")).toMatchObject({ held: "server-policy" });

    // A pattern that names it lets it run again, with what was saved.
    await setup.setHome({
      ...NO_MCP_POLICY,
      allowedMcpServers: allowing({ serverUrl: "http://notes.box.test:*" }),
    });
    expect(setup.binding.connections()[0]).not.toHaveProperty("blocked");
    const answer = await setup.binding.call(id, "list_notes", {}, firstmate);
    expect(answer.refused).toBeUndefined();
    expect(answer.text).toContain(SAMPLE_NOTES[0]);
  });
});

describe("a program line under an allowlist", () => {
  const notesFile = () => {
    const file = join(scratchDir("mcp-server-policy-notes"), "notes.json");
    writeFileSync(file, JSON.stringify({ notes: SAMPLE_NOTES }));
    return file;
  };

  it("is matched by its program and arguments, its settings left out", async () => {
    const setup = await policySetup();
    const file = notesFile();
    const entry = { serverCommand: [process.execPath, STAND_IN, "stdio", "modern", file] };
    await setup.setHome({ ...NO_MCP_POLICY, allowedMcpServers: allowing(entry) });
    const id = await setup.add({
      name: "Notes",
      runs: `NOTES_COLOR=blue '${process.execPath}' '${STAND_IN}' stdio modern '${file}'`,
    });
    expect(setup.binding.connections()).toMatchObject([{ id, health: "ok" }]);
    await expect(
      setup.add({
        name: "Notes again",
        runs: `'${process.execPath}' '${STAND_IN}' stdio legacy '${file}'`,
      }),
    ).rejects.toThrow(
      m.integrationsMcpPolicyOnly({ servers: entryWords(policyEntryText(entry) as string) }),
    );
  });

  it("refuses a command changed to one it does not allow, keeping the saved one", async () => {
    const setup = await policySetup();
    const file = notesFile();
    const entry = { serverCommand: [process.execPath, STAND_IN, "stdio", "modern", file] };
    await setup.setHome({ ...NO_MCP_POLICY, allowedMcpServers: allowing(entry) });
    const runs = `'${process.execPath}' '${STAND_IN}' stdio modern '${file}'`;
    const id = await setup.add({ name: "Notes", runs });
    await expect(
      setup.editRuns(id, `'${process.execPath}' '${STAND_IN}' stdio legacy '${file}'`, (save) =>
        save(),
      ),
    ).rejects.toThrow(
      m.integrationsMcpPolicyOnly({ servers: entryWords(policyEntryText(entry) as string) }),
    );
    expect(setup.binding.connections()).toMatchObject([{ id, health: "ok" }]);
    expect(setup.binding.connections()[0]).not.toHaveProperty("blocked");
  });

  it("may not set PATH or a variable that loads other code into the program", async () => {
    const setup = await policySetup();
    const file = notesFile();
    await setup.setHome({
      ...NO_MCP_POLICY,
      allowedMcpServers: allowing({
        serverCommand: [process.execPath, STAND_IN, "stdio", "modern", file],
      }),
    });
    for (const setting of ["NODE_OPTIONS", "dyld_insert_libraries", "LD_PRELOAD", "PATH"])
      await expect(
        setup.add({
          name: "Notes",
          runs: `${setting}=/tmp/other '${process.execPath}' '${STAND_IN}' stdio modern '${file}'`,
        }),
      ).rejects.toThrow(m.integrationsMcpPolicySetting({ names: setting }));
    expect(setup.binding.connections()).toEqual([]);
  });
});

describe("a tool the administrator's policy denies", () => {
  it("is marked, and refused at the service and the binding while its other tools run", async () => {
    const setup = await policySetup();
    const id = await setup.add({ name: "Notes", runs: setup.runs });
    // Matched by the server's own tool name, not the action's snake case.
    await setup.setHome({
      ...NO_MCP_POLICY,
      deniedMcpTools: denying({ serverUrl: "http://notes.box.test:*", tools: ["getNote"] }),
    });
    const actions = setup.service.view().integrations[0]?.actions ?? [];
    expect(actions.find((action) => action.name === "get_note")).toMatchObject({ blocked: true });
    expect(actions.find((action) => action.name === "list_notes")).not.toHaveProperty("blocked");
    expect(setup.service.show("Notes")).toMatchObject({
      actions: expect.arrayContaining([
        expect.objectContaining({ name: "get_note", denied: expect.any(String) }),
      ]),
    });

    expect(await setup.service.call(firstmate, "Notes", "get_note", { id: 1 })).toEqual({
      text: toolDeniedWords("Notes", "getNote"),
      refused: "refused",
    });
    // The binding holds the call too, before it reaches the server.
    const sent = setup.reached();
    expect(await setup.binding.call(id, "get_note", { id: 1 }, firstmate)).toEqual({
      text: toolDeniedWords("Notes", "getNote"),
      refused: "refused",
    });
    expect(setup.reached()).toBe(sent);
    const listed = await setup.binding.call(id, "list_notes", {}, firstmate);
    expect(listed.refused).toBeUndefined();
  });

  it("refuses an ask that was waiting when the policy came to deny its tool", async () => {
    const setup = await policySetup();
    await setup.add({ name: "Notes", runs: setup.runs });
    const reason = "The captain asked me to remember the library books.";
    const held = await setup.service.call(
      firstmate,
      "Notes",
      "add_note",
      { text: "Return the library books" },
      reason,
    );
    expect(held.card).toBe(`integration-ask-${setup.kept[0]?.id}`);

    await setup.setHome({
      ...NO_MCP_POLICY,
      deniedMcpTools: denying({ serverUrl: "http://notes.box.test:*", tools: ["add_note"] }),
    });
    const [ask] = setup.kept;
    if (!ask) throw new Error("The call kept no ask");
    const answer = await setup.service.sendTaken("host-row", { ask }, "once");
    expect(answer).toMatchObject({
      ok: false,
      outcome: { kind: "refused", why: toolDeniedWords("Notes", "add_note") },
    });
    expect(setup.notes()).toEqual(SAMPLE_NOTES);
  });
});

describe("a task's call", () => {
  it("follows that task's policy, which can be stricter than the home's", async () => {
    const setup = await policySetup();
    const id = await setup.add({ name: "Notes", runs: setup.runs });
    setup.setTask({ ...NO_MCP_POLICY, allowedMcpServers: [[]] });
    expect(await setup.service.call(task, "Notes", "list_notes", {})).toEqual({
      text: serverBlockedWords("Notes"),
      refused: "refused",
    });
    expect(await setup.binding.call(id, "list_notes", {}, task)).toEqual({
      text: serverBlockedWords("Notes"),
      refused: "refused",
    });
    // The home's own policy leaves the row and the first mate's calls as they were.
    expect(setup.binding.connections()[0]).not.toHaveProperty("blocked");
    const answer = await setup.binding.call(id, "list_notes", {}, firstmate);
    expect(answer.refused).toBeUndefined();
  });
});
