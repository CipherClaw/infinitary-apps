import type { CallToolResult, Client } from "@modelcontextprotocol/client";
import { X_CONSOLE_PAGE, X_CONTENT, X_DATA_KEPT_DAYS } from "@shared/x";
import type { IntegrationAnswer } from "../../binding";
import { toolAnswer } from "./mcpActions";
import { creditsDepleted, handleOf, X_WHO_TOOL } from "./x";

/**
 * What the MCP binding keeps for each X row beside its link
 * (docs/integrations.md, "X"): who the row signed in as, how long X's words
 * stay in saved conversations, and whether the person's credits ran out.
 */

/** How long X's words stay in saved conversations, and their name (docs/task-retention.md, "Words from outside"). */
export const X_KEPT = { days: X_DATA_KEPT_DAYS, what: X_CONTENT } as const;

/**
 * Who a sign-in at X's address is, read once as it is made: X's own
 * `get_users_me` answers the @handle the row then shows as its account.
 * An answer that names none gives undefined; the row still works.
 */
export async function xAccountOf(client: Client): Promise<string | undefined> {
  const result = (await client
    .callTool({ name: X_WHO_TOOL, arguments: {} })
    .catch(() => undefined)) as CallToolResult | undefined;
  if (!result || result.isError) return undefined;
  return handleOf(toolAnswer(result).text, result.structuredContent);
}

/**
 * The X rows whose last call X answered that the person's credits ran out
 * (a 402, or X's tool answer passing one on), until a call goes through: the
 * row says so (`outOfCredits`). Kept in memory, so a restart forgets it
 * until X says it again. `changed` tells the window a row's mark moved.
 */
export function xCredits(changed: () => void) {
  const out = new Set<string>();
  const ranOut = (id: string, name: string): IntegrationAnswer => {
    if (!out.has(id)) {
      out.add(id);
      changed();
    }
    return {
      // i18n-exempt: words served to the crew, which stay English
      text: `X says ${name}'s credits ran out, so nothing ran. The person adds credits in X's developer console (${X_CONSOLE_PAGE}); do not call again until they say so.`,
      refused: "refused",
    };
  };
  return {
    has: (id: string) => out.has(id),
    forget: (id: string) => out.delete(id),
    ranOut,
    /** A tool's answer at an X row: the credits refusal when it says they ran out, and otherwise the answer, clearing the mark. */
    answered: (id: string, name: string, result: CallToolResult): IntegrationAnswer => {
      const answer = toolAnswer(result);
      if (result.isError && creditsDepleted(answer.text)) return ranOut(id, name);
      if (!result.isError && out.delete(id)) changed();
      return answer;
    },
  };
}
