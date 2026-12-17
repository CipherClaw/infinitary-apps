import type { SummaryPoint } from "@shared/summaryPoint";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { fakeBinding } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { agyFieldGuide, agyListTokens, agyServedTool } from "../antigravity/toolBudget";
import { APP_TOOL_COMMANDS, appCommandDescription, isBridgedAppTool } from "../axi/appToolRegistry";
import { appToolCommandsOn } from "../axi/appToolSwitch";
import { DISTINCTIVE_BRIDGED_APP_TOOLS } from "../axi/appToolWords";
import { compactionNow } from "../session/compaction";
import type { SessionBinding } from "../session/session";
import type { BoundTool } from "../session/tools";
import { seedProject } from "../workspace/seedProject";
import { SUPERVISOR_STEER } from "./crewRuntime";

// Intent: INF-9584's approved plan, part 6 (`switch`): each runtime's switch,
// left off, serves a crewmate exactly the tools it had; on, a crewmate with a
// shell is served no bridged app tool, its shell holds them as commands, its
// prompt carries one line per command and names commands, and Antigravity's
// field guide and tool budget shrink to what stays. An unsafe data reader,
// with no shell, keeps its tools.

fakeCrewTimersEachTest();

type Backend = "pi" | "claude" | "antigravity";

async function opened(
  backend: Backend,
  on: boolean | ((backend: string) => boolean),
  reader = false,
  summaryPoint?: () => SummaryPoint,
) {
  const crewmate = fakeCrewmate();
  const granted: { taskId: string; tools: string[] }[] = [];
  const h = setup(crewmate, {
    alsoServes: ["claude", "antigravity"],
    bind: async (accountId): Promise<SessionBinding> =>
      backend === "pi" ? fakeBinding(accountId) : { backend, accountId: accountId ?? "acct" },
    taskCommands: {
      grant: (taskId) => ({ env: { INFINITARY_AXI_KEY: `/channel/${taskId}.key` }, path: [] }),
      grantAppTools: (taskId, tools) => {
        granted.push({ taskId, tools: tools.map((tool) => tool.name) });
        return { env: { INFINITARY_AXI_KEY: `/channel/${taskId}.key` }, path: ["/app/axi-bin"] };
      },
    },
    appToolCommands: typeof on === "function" ? on : () => on,
    ...(summaryPoint ? { summaryPoint } : {}),
  });
  seedProject(h.db, {
    id: "meterlab",
    name: "Meterlab",
    path: scratchDir("inf-app-commands-"),
    origin: "https://github.com/octo/meterlab.git",
    delivery: "queue-pr",
  });
  await h.supervisor.intake.commission({
    title: "Load saved readings whole",
    intent: {
      ...intentOf("a saved meter reading loses its unit"),
      ...(reader ? { constraints: [{ kind: "read-only" as const }] } : {}),
    },
    repoId: "meterlab",
    shape: reader ? { unsafe_data_reader: true } : { kind: "fix" },
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  const spec = h.sessionSpecs.at(-1);
  if (!spec) throw new Error("no session opened");
  return { spec, granted, brief: crewmate.promptCalls[0] ?? "", h, crewmate };
}

const served = (tools: readonly BoundTool[]) => tools.map((tool) => tool.name);
const BRIDGED_COUNT = APP_TOOL_COMMANDS.reduce((sum, def) => sum + def.verbs.length, 0);
const mentions = (text: string) =>
  DISTINCTIVE_BRIDGED_APP_TOOLS.filter((name) => new RegExp(`\\b${name}\\b`).test(text));

describe.each<Backend>(["pi", "claude", "antigravity"])("a %s crewmate", (backend) => {
  it("is served its bridged tools as today while the switch is off", async () => {
    const { spec, granted, brief } = await opened(backend, false);
    expect(spec.appCommands).toBeUndefined();
    expect(served(spec.tools).filter(isBridgedAppTool).length).toBeGreaterThan(0);
    expect(spec.instructions.base).not.toContain("infinitary-task-axi");
    expect(mentions(brief)).toContain("open_change");
    // Its shell still holds the bridged tools it is also served.
    expect(granted[0]?.tools).toEqual(served(spec.tools).filter(isBridgedAppTool));
  });

  it("holds its bridged tools only as commands while the switch is on", async () => {
    const off = await opened(backend, false);
    const { spec, granted, brief } = await opened(backend, true);
    const bridged = served(off.spec.tools).filter(isBridgedAppTool);
    expect(served(spec.tools).filter(isBridgedAppTool)).toEqual([]);
    expect(served(spec.tools)).toEqual(served(off.spec.tools).filter((n) => !isBridgedAppTool(n)));
    expect(served(spec.appCommands ?? [])).toEqual(bridged);
    expect(granted[0]?.tools).toEqual(bridged);
    expect(bridged.length).toBeLessThanOrEqual(BRIDGED_COUNT);
    // A command's line describes only the verbs the seat holds (INF-11054 item 7).
    for (const def of APP_TOOL_COMMANDS.filter((d) =>
      d.verbs.some((v) => bridged.includes(v.tool)),
    )) {
      const held = def.verbs.filter((v) => bridged.includes(v.tool)).map((v) => v.verb);
      expect(spec.instructions.base).toContain(
        `\`${def.command}\`: ${appCommandDescription(def, held)}\n`,
      );
      // Each held verb has its call template (INF-13056, part `call-templates`).
      for (const verb of held)
        expect(spec.instructions.base).toContain(`  - \`${def.command} ${verb}`);
    }
    expect(spec.instructions.base).toContain(
      '  - `infinitary-task-axi report --text "<The report: outcome first, then what you verified; plain prose>" --summary "<summary>" [--check-back-minutes <minutes> --check-back-waiting-for "<What you wait for.>"] [--needs-firstmate "<needs_firstmate>"]`',
    );
    expect(spec.instructions.base).not.toContain("before first use");
    expect(mentions(spec.instructions.base)).toEqual([]);
    expect(mentions(brief)).toEqual([]);
    expect(brief).toContain("infinitary-change-axi open");
  });
});

// Intent: INF-9584's approved plan, part 9 (`switch-on`), as the captain revised it: "turn on
// everything in alpha, but off in release builds". The switch here is the shipped table, read
// at an alpha and a release version with no environment setting.
describe.each<Backend>(["pi", "claude", "antigravity"])(
  "a %s crewmate on the shipped switch",
  (backend) => {
    const shipped = (version: string) => (b: string) => appToolCommandsOn(b, { version, env: {} });

    it("is served commands on an alpha build", async () => {
      const { spec, granted, brief } = await opened(backend, shipped("0.1.30-alpha.4"));
      expect(served(spec.tools).filter(isBridgedAppTool)).toEqual([]);
      expect(served(spec.appCommands ?? []).length).toBeGreaterThan(0);
      expect(granted[0]?.tools).toEqual(served(spec.appCommands ?? []));
      expect(spec.instructions.base).toContain("infinitary-task-axi report");
      expect(brief).toContain("infinitary-change-axi open");
    });

    it("is served its tools on a release build", async () => {
      const { spec, brief } = await opened(backend, shipped("0.1.30"));
      expect(spec.appCommands).toBeUndefined();
      expect(served(spec.tools)).toEqual(expect.arrayContaining(["report", "emit_card", "tasks"]));
      expect(spec.instructions.base).not.toContain("infinitary-task-axi");
      expect(mentions(brief)).toContain("open_change");
    });
  },
);

it("shrinks Antigravity's field guide and tool budget to what stays when on", async () => {
  const off = (await opened("antigravity", false)).spec.tools;
  const on = (await opened("antigravity", true)).spec.tools;
  expect(agyFieldGuide(on).length).toBeLessThan(agyFieldGuide(off).length);
  expect(agyListTokens(on.map(agyServedTool))).toBeLessThan(agyListTokens(off.map(agyServedTool)));
});

it("keeps an unsafe data reader on its tools whatever the switch", async () => {
  const off = await opened("pi", false, true);
  const on = await opened("pi", true, true);
  expect(served(on.spec.tools)).toEqual(served(off.spec.tools));
  // A reader has no shell to hold commands, so it keeps its app tools as tools.
  expect(served(on.spec.tools)).toEqual(expect.arrayContaining(["report", "emit_card"]));
  expect(on.spec.appCommands).toBeUndefined();
  expect(on.spec.instructions.base).not.toContain("infinitary-task-axi");
});

// Review finding on part 6: a wake the host sends a crewmate later, outside
// its open, still names the app's tools in the words its conversation holds.
it("names commands in a wake the host sends a crewmate whose switch is on", async () => {
  const { h, crewmate } = await opened("pi", true);
  const taskId = h.tasks.list()[0]?.id ?? "";
  await endTurn(crewmate, taskId);
  await h.supervisor.steer.steerInternal(
    taskId,
    {
      facts: {
        kind: "checks-settled",
        outcome: "first-failure",
        change: "PR #23",
        checks: [{ name: "unit", state: "failure" }],
      },
    },
    SUPERVISOR_STEER,
  );
  await tick();
  const woke = crewmate.promptCalls.at(-1) ?? "";
  expect(woke).toContain("The first failed check on PR #23");
  expect(woke).toContain("infinitary-change-axi check");
  expect(woke).not.toContain("check_change");
});

// Intent: INF-9709's approved plan, part summary-point, on the captain's answer "After the same
// work as tools: the full saving on long sessions": under Automatic a session served commands
// summarizes sooner by the tool text it is no longer served, less the command lines served in
// their place, read from that session's own served tools; a number the person chose stays as
// set, and a session served tools keeps the app's 300,000.
describe.each<Backend>(["pi", "claude"])("a %s crewmate's summary point", (backend) => {
  // The provider's view of a tool and the prompt's command block, each counted at four
  // characters a token, worked out here from what the session was served.
  const tokens = (text: string) => Math.ceil(text.length / 4);
  const toolText = (tools: readonly BoundTool[]) =>
    tools.reduce(
      (sum, tool) =>
        sum +
        tokens(
          JSON.stringify({
            name: tool.name,
            description: tool.description,
            input_schema: tool.parameters,
          }),
        ),
      0,
    );
  const commandBlock = (prompt: string) =>
    /The app's tools for this task are commands in your shell[\s\S]*?each answers in turn\./.exec(
      prompt,
    )?.[0] ?? "";

  it("comes sooner under Automatic by the tool text a commands session is not served", async () => {
    let point: SummaryPoint = "automatic";
    const tools = await opened(backend, false, false, () => point);
    const commands = await opened(backend, true, false, () => point);
    const rule = (spec: typeof tools.spec) => compactionNow(spec.compaction);
    expect(rule(tools.spec)).toEqual({ maxContextTokens: 300_000, belowPriceStep: true });
    const block = commandBlock(commands.spec.instructions.base);
    expect(block).toContain("infinitary-task-axi");
    const unserved = toolText(commands.spec.appCommands ?? []) - tokens(block);
    // Twenty-odd tools' schemas: thousands of tokens, never the whole point.
    expect(unserved).toBeGreaterThan(5_000);
    expect(unserved).toBeLessThan(20_000);
    expect(rule(commands.spec)).toEqual({
      maxContextTokens: 300_000 - unserved,
      belowPriceStep: true,
    });
    // A point the person chose, or each model's limit, stays as set.
    point = 200_000;
    expect(rule(commands.spec)).toEqual({ maxContextTokens: 200_000 });
    point = "model";
    expect(rule(commands.spec)).toEqual({});
    // Back on Automatic, the commands session's point is its own again.
    point = "automatic";
    expect(rule(commands.spec)?.maxContextTokens).toBe(300_000 - unserved);
  });
});
