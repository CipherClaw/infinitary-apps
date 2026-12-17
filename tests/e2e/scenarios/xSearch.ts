import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

/**
 * The first mate searches X through the X row (`integrations-x.spec.ts`): a
 * message carrying this marker has it call X's `search_posts_recent` once
 * through `use_integration`, and it says what came back.
 */
export const X_SEARCH_MARKER = "search X for what people say about the launch";
export const X_SEARCH_QUERY = "infinitary launch";
export const X_SEARCH_REASON = "You asked what people say about the launch on X.";

export const xSearch: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!isFirstmate || !wantsStream) return undefined;
    const current = sinceLastUser(body);
    if (!current.user.includes(X_SEARCH_MARKER)) return undefined;
    if (current.results.length > 0) return { text: "X answered the search." };
    return {
      calls: [
        {
          name: "use_integration",
          args: {
            name: "X",
            action: "search_posts_recent",
            input: { query: X_SEARCH_QUERY },
            reason: X_SEARCH_REASON,
          },
        },
      ],
    };
  };
