import { describe, expect, it } from "vitest";
import { CREWMATE_TOOLS, NOTE_PROGRESS_TOOL_DESCRIPTION } from "../pi/crewmateTaskTools";
import { verbCallTemplate } from "./appToolCommands";
import {
  type AppToolSwitch,
  appCommandLines,
  appCommandsNote,
  appToolCommandsOn,
} from "./appToolSwitch";

// Intent: INF-9584's approved plan, part 6 (`switch`): each runtime's switch
// has an alpha setting and a release setting, an alpha being a build whose
// version is an alpha; an environment setting turns it on for a test or
// evaluation run.

const ALPHA = "0.8.16-alpha.131";
const RELEASE = "0.8.16";
// Each runtime's alpha and release settings differ, so a wrong read shows.
const SPLIT: AppToolSwitch = {
  claude: { alpha: true, release: false },
  pi: { alpha: false, release: true },
  antigravity: { alpha: true, release: false },
};
const NO_ENV = {};

describe("appToolCommandsOn", () => {
  it("reads the alpha setting on an alpha build and the release setting otherwise", () => {
    expect(appToolCommandsOn("claude", { version: ALPHA, env: NO_ENV }, SPLIT)).toBe(true);
    expect(appToolCommandsOn("claude", { version: RELEASE, env: NO_ENV }, SPLIT)).toBe(false);
    expect(appToolCommandsOn("pi", { version: ALPHA, env: NO_ENV }, SPLIT)).toBe(false);
    expect(appToolCommandsOn("pi", { version: RELEASE, env: NO_ENV }, SPLIT)).toBe(true);
    // A beta or a local build's version is no alpha.
    expect(appToolCommandsOn("claude", { version: "0.8.16-beta.2", env: NO_ENV }, SPLIT)).toBe(
      false,
    );
  });

  // Intent: INF-9584's approved plan, part 9 (`switch-on`), as the captain revised it: "turn on
  // everything in alpha, but off in release builds".
  it("serves commands on every runtime in an alpha build and tools in a release build", () => {
    for (const runtime of ["claude", "pi", "antigravity"]) {
      expect(appToolCommandsOn(runtime, { version: ALPHA, env: NO_ENV }), runtime).toBe(true);
      expect(appToolCommandsOn(runtime, { version: RELEASE, env: NO_ENV }), runtime).toBe(false);
    }
  });

  it("turns on the runtimes the environment setting names, whatever the build", () => {
    const env = { INFINITARY_APP_TOOL_COMMANDS: "Claude, antigravity" };
    expect(appToolCommandsOn("claude", { version: RELEASE, env })).toBe(true);
    expect(appToolCommandsOn("antigravity", { version: RELEASE, env })).toBe(true);
    expect(appToolCommandsOn("pi", { version: RELEASE, env })).toBe(false);
    const all = { INFINITARY_APP_TOOL_COMMANDS: "all" };
    for (const runtime of ["claude", "pi", "antigravity"])
      expect(appToolCommandsOn(runtime, { version: RELEASE, env: all })).toBe(true);
    // It only turns runtimes on: another word leaves the table's setting.
    expect(
      appToolCommandsOn(
        "pi",
        { version: RELEASE, env: { INFINITARY_APP_TOOL_COMMANDS: "off" } },
        SPLIT,
      ),
    ).toBe(true);
  });

  it("serves tools to a runtime it has no switch for", () => {
    expect(
      appToolCommandsOn("openai", { version: ALPHA, env: { INFINITARY_APP_TOOL_COMMANDS: "all" } }),
    ).toBe(false);
  });
});

// Intent: INF-11054 item 7: a seat holding only some of a command's verbs was told the command
// files follow-ups or checks CI status, and its calls of those verbs were refused as unknown.
// INF-13056's approved plan, part `call-templates`: the lines carry one call template per held
// verb, its required flags with placeholders, and no longer order a help read before first use.
// The schemas are the crewmate's own tools, so each template below is worked out from them.
// INF-13348's approved plan, part `progress-plan-first-call`: in all 18 progress-cadence commands
// trials of INF-13089 progress was the first call, with no help read and no plan, and no trial
// called it between steps; so progress's template shows the plan with its shape, and
// note_progress's description, which says when to call it and to send the plan, sits whole under
// it.
// INF-13348's approved plan, part `templates-common-flags`: in INF-13089's Claude round the call
// after a help read added one flag the template did not show, tasks --key on 54 of 79 reads,
// forge read --fields on 62 of 62 and report --summary on 50 of 51; so those templates show that
// flag, a list's flag twice as help says to repeat it. Every other verb keeps its required flags
// only and no description.
// INF-13677's approved plan, part `commands-words-less-output`: a template's placeholder is its
// field's own description, word for word, when it fits in 64 characters, else the field's name,
// since commands sessions shown "<text>" wrote progress's first note at three times the tools
// length; and report shows --needs-firstmate with its value, in brackets as passed only when it
// applies, since Claude sent it as a bare switch and then sent each whole report again.
describe("appCommandLines", () => {
  const holding = (...names: string[]) =>
    CREWMATE_TOOLS.filter((tool) => names.includes(tool.name));

  it("says only what the held verbs do and gives each held verb's template", () => {
    expect(
      appCommandLines(holding("report", "note_progress", "start_program", "tasks", "emit_card")),
    ).toEqual([
      [
        "- `infinitary-task-axi`: Report finished work, note timeline progress, start programs, and query the task record.",
        '  - `infinitary-task-axi report --text "<The report: outcome first, then what you verified; plain prose>" --summary "<summary>" [--check-back-minutes <minutes> --check-back-waiting-for "<What you wait for.>"] [--needs-firstmate "<needs_firstmate>"]`',
        "  - `infinitary-task-axi progress --text \"<One line, sentence case, factual>\" --plan-json <{label: string; short: string; state: 'done'|'current'|'next'|'skipped'}[]>`",
        `    ${NOTE_PROGRESS_TOOL_DESCRIPTION}`,
        "  - `infinitary-task-axi program`",
        '  - `infinitary-task-axi tasks --key "<One task by key or id>" [--field "<field>"] [--limit <limit>]`',
      ].join("\n"),
      [
        "- `infinitary-card-axi`: Show cards to the captain.",
        '  - `infinitary-card-axi emit --title "<Short sentence-case title>" --id "<Stable kebab-case id>" --body-file "<body_file>" [--actions-json <json|@file>] [--asking]`',
        "    A decision gives 2 or 3 actions and marks exactly one default, the step you would take; every action closes the card, and changes come by reply, never a revise button.",
        '    A hand-off is a decision naming site and why, with exactly one action whose effect is { kind: "open", target: "browser" }, labeled as their step such as Open browser and sign in, beside one such as Leave waiting.',
      ].join("\n"),
    ]);
  });

  it("names a required field's allowed values, a number bare, a JSON value's forms and a shown list twice", () => {
    expect(
      appCommandLines(holding("github_read", "github_write", "read_workflow", "prepare_change")),
    ).toEqual([
      [
        "- `infinitary-change-axi`: Prepare change stories.",
        "  - `infinitary-change-axi prepare --story <json|@file>`",
      ].join("\n"),
      [
        "- `infinitary-forge-axi`: Read where your project lives, write where your project lives, and inspect CI workflow runs and logs.",
        '  - `infinitary-forge-axi read --path "<path>" --fields "<fields>" --fields "<fields>"`',
        '  - `infinitary-forge-axi write --method <POST|PATCH|PUT|DELETE> --path "<path>" [--body "<The request\'s JSON text>"] [--allowance "<allowance>"]`',
        "  - `infinitary-forge-axi workflow --run-id <runId> [--job-id <Job whose log to read; omit for a short run read.>] [--limit <limit>]`",
      ].join("\n"),
    ]);
  });

  it("shows a field's description as its placeholder only when it fits in 64 characters and the shell keeps it", () => {
    const at64 = "x".repeat(63) + ".";
    const parameters = {
      type: "object",
      properties: {
        fits: { type: "string", description: at64 },
        long: { type: "string", description: `${at64}y` },
        quoted: { type: "string", description: 'Say "done"' },
        bare: { type: "string" },
        count: { type: "integer", description: "How many" },
        listed: { type: "array", items: { type: "string" }, description: "One name" },
      },
      required: ["fits", "long", "quoted", "bare", "count"],
    };
    expect(verbCallTemplate("cmd", "go", parameters, ["listed"])).toBe(
      `cmd go --fits "<${at64}>" --long "<long>" --quoted "<quoted>" --bare "<bare>" --count <How many> --listed "<One name>" --listed "<One name>"`,
    );
    expect(verbCallTemplate("cmd", "go", parameters, [], ["listed"])).toContain(
      '[--listed "<One name>" --listed "<One name>"]',
    );
  });

  // INF-9709's approved plan, part `command-templates`: on the alpha day 177 of 206 Claude build
  // sessions read help, most often for report, tasks, the change verbs and forge's workflow and
  // write; the flags their next call added now sit in brackets after the ones every call sends.
  it("writes a shown small object as a flag per field, a shown switch bare and a long shape as JSON", () => {
    const parameters = {
      type: "object",
      properties: {
        wait: {
          type: "object",
          properties: { minutes: { type: "number" }, why: { type: "string", description: "Why" } },
          required: ["minutes", "why"],
        },
        quiet: { type: "boolean" },
        story: {
          type: "object",
          properties: Object.fromEntries(
            Array.from({ length: 12 }, (_, i) => [`part_${i}`, { type: "string" }]),
          ),
        },
        name: { type: "string", description: "Name" },
      },
      required: ["name"],
    };
    expect(verbCallTemplate("cmd", "go", parameters, [], ["wait", "quiet", "story"])).toBe(
      'cmd go --name "<Name>" [--wait-minutes <minutes> --wait-why "<Why>"] [--quiet] [--story <json|@file>]',
    );
  });

  it("puts emit's action rules under its template, and the hand-off's only where the card can hand off", () => {
    const emit = CREWMATE_TOOLS.find((tool) => tool.name === "emit_card");
    if (!emit) throw new Error("emit_card missing");
    const rules = (lines: string[]) =>
      (lines[0] ?? "").split("\n").filter((line) => line.startsWith("    "));
    const decision =
      "    A decision gives 2 or 3 actions and marks exactly one default, the step you would take; every action closes the card, and changes come by reply, never a revise button.";
    expect(rules(appCommandLines([emit]))).toEqual([
      decision,
      '    A hand-off is a decision naming site and why, with exactly one action whose effect is { kind: "open", target: "browser" }, labeled as their step such as Open browser and sign in, beside one such as Leave waiting.',
    ]);
    // A crewmate whose task has no browser is bound emit_card without browser_handoff.
    const { browser_handoff: _handoff, ...properties } = (
      emit.parameters as unknown as { properties: Record<string, unknown> }
    ).properties;
    const plain = { ...emit, parameters: { ...emit.parameters, properties } };
    expect(rules(appCommandLines([plain]))).toEqual([decision]);
  });

  // INF-13683's baseline: 58 of Claude's 81 failed commands lines were `tasks --key <key> --full`,
  // under a line saying to "add `--full`" with no verb beside it; it now names --full with --help.
  it("orders no help read and says when to read a verb's help", () => {
    const note = appCommandsNote(holding("report")) ?? "";
    expect(note).not.toContain("before first use");
    expect(note).toContain(
      "Call a verb from its template. Read `<command> <verb> --help` when you need a flag the template does not show, and `<command> <verb> --help --full` for a field's whole rule.",
    );
  });
});
