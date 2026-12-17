import {
  type IntegrationsView,
  integrationsViewSchema,
  integrationViewSchema,
} from "@shared/integrations";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// X's credits line (`x-integration`, the approved X plan): a view from before
// reads each integration row strictly, so it is never answered or pushed
// `outOfCredits` and reads the X row as any MCP row; a view naming the
// change reads the line.
it("leaves an X row's spent credits out for a view without the change", async () => {
  const listed: IntegrationsView = {
    integrations: [
      {
        id: "mcp-x",
        kind: "mcp",
        name: "X",
        account: "@standin_person",
        health: "ok",
        paused: false,
        runs: "https://api.x.com/mcp",
        runsAt: { kind: "address", host: "api.x.com" },
        actions: [],
        outOfCredits: true,
      },
    ],
    addable: [],
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:integrations:list") return listed;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const changes = [
    "mcp-command-edit",
    "integration-sign-in-attempts",
    "integration-runs-at",
    "mcp-own-app-token-host",
  ];
  const older = await connectClient(grant, { changes });
  const current = await connectClient(grant, { changes: [...changes, "x-integration"] });
  const olderView = integrationsViewSchema.extend({
    integrations: z.array(integrationViewSchema.omit({ outOfCredits: true }).strict()),
  });
  const asOlder = {
    ...listed,
    integrations: listed.integrations.map(({ outOfCredits: _spent, ...row }) => row),
  };
  expect(olderView.parse(await older.invoke("inf:integrations:list", []))).toEqual(asOlder);
  expect(await current.invoke("inf:integrations:list", [])).toEqual(listed);
  at.events.emit("inf:integrations", listed);
  const pushed = await older.push((push) => push.channel === "inf:integrations");
  expect(olderView.parse(pushed.payload)).toEqual(asOlder);
  expect((await current.push((push) => push.channel === "inf:integrations")).payload).toEqual(
    listed,
  );
  await older.close();
  await current.close();
});
