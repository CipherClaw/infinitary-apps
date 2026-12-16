import { type LiveVoiceView, liveVoiceViewSchema } from "@shared/liveVoice";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// Live voice models on Amazon Bedrock, OpenAI and OpenRouter
// (`live-voice-sources.md`): a view from before the change reads a source as
// a closed set, so it gets the list without what it cannot read, and still
// sees the models it knows.

const olderSource = z.enum(["xai", "gemini"]);
const olderView = z.strictObject({
  pick: z.strictObject({ source: olderSource, model: z.string() }).nullable(),
  state: z.enum(["none", "ready", "unavailable"]),
  models: z.array(z.strictObject({ source: olderSource, model: z.string(), name: z.string() })),
  geminiKey: z.string(),
  approvals: z.strictObject({ xai: z.number().optional(), gemini: z.number().optional() }),
  approvalVersion: z.number(),
  check: z.strictObject({ outcome: z.string() }).optional(),
});

const grok = { source: "xai", model: "grok-voice-latest", name: "Grok Voice" } as const;
const live = { source: "openai", model: "gpt-live-1.1", name: "GPT-Live 1.1" } as const;

const list = (pick: LiveVoiceView["pick"]): LiveVoiceView => ({
  pick,
  state: "ready",
  models: [grok, live],
  geminiKey: "none",
  approvals: { xai: 1, openai: 1 },
  approvalVersion: 1,
  check: { outcome: "passed" },
});

async function reads(view: LiveVoiceView, changes: string[]): Promise<unknown> {
  const at = await home({ dispatch: (async () => view) as CoreDispatch });
  const client = await connectClient(await at.join(), { changes });
  try {
    return await client.invoke("inf:settings:live-voice", []);
  } finally {
    await client.close();
  }
}

it("shows an older view the models it knows, and a pick it does not know as none", async () => {
  const read = olderView.parse(await reads(list({ source: "openai", model: live.model }), []));
  expect(read).toEqual({
    pick: null,
    state: "none",
    models: [grok],
    geminiKey: "none",
    approvals: { xai: 1 },
    approvalVersion: 1,
  });
});

it("keeps an older view's own pick and its test call's result", async () => {
  const pick = { source: "xai", model: grok.model } as const;
  const read = olderView.parse(await reads(list(pick), []));
  expect(read).toMatchObject({ pick, state: "ready", check: { outcome: "passed" } });
});

it("shows a current view the whole list", async () => {
  const view = list({ source: "openai", model: live.model });
  expect(liveVoiceViewSchema.parse(await reads(view, ["live-voice-sources"]))).toEqual(view);
});
