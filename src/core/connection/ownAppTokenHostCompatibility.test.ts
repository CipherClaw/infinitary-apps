import { type IntegrationsView, integrationsViewSchema } from "@shared/integrations";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// The host an own app's code and secret go to (`mcp-own-app-token-host`; the
// captain's answer to question 1 of the X integration plan, "the waiting form
// names the token host"): a view from before reads the integrations view's
// `signingIn` strictly, so it is never answered or pushed that host and reads
// the wait as before; a view naming the change reads it.
it("leaves a waiting sign-in's token host out for a view without the change", async () => {
  const waiting: IntegrationsView = {
    integrations: [],
    addable: [{ kind: "mcp", name: "MCP server" }],
    signingIn: {
      name: "X",
      attempt: "3f1c9a52-7d4e-4b8a-9e0f-2a6b5c8d1e47",
      page: "https://x.com/i/oauth2/authorize?client_id=infinitary",
      tokenHost: "api.x.com",
    },
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:integrations:list") return waiting;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const changes = ["mcp-command-edit", "integration-sign-in-attempts", "integration-runs-at"];
  const older = await connectClient(grant, { changes });
  const current = await connectClient(grant, {
    changes: [...changes, "mcp-own-app-token-host"],
  });
  const olderView = integrationsViewSchema.extend({
    signingIn: z
      .object({ name: z.string(), attempt: z.string().optional(), page: z.string() })
      .strict()
      .optional(),
  });
  const { tokenHost: _tokenHost, ...withoutHost } = waiting.signingIn ?? { name: "", page: "" };
  const asOlder = { ...waiting, signingIn: withoutHost };
  expect(olderView.parse(await older.invoke("inf:integrations:list", []))).toEqual(asOlder);
  expect(await current.invoke("inf:integrations:list", [])).toEqual(waiting);
  at.events.emit("inf:integrations", waiting);
  const pushed = await older.push((push) => push.channel === "inf:integrations");
  expect(olderView.parse(pushed.payload)).toEqual(asOlder);
  expect((await current.push((push) => push.channel === "inf:integrations")).payload).toEqual(
    waiting,
  );
  await older.close();
  await current.close();
});
