import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type SimpleStreamOptions,
  type StreamFunction,
} from "@earendil-works/pi-ai";
import { CustomApiError } from "./customApiPolicy";
import { type CustomGeneration, generateCustomApi } from "./customApiProtocol";
import type { CustomApiTransport } from "./customApiTransport";

/** Only checked capabilities and the requested level enter the guarded Pi path. */
export function customApiStream(
  acquire: (
    modelId: string,
    signal?: AbortSignal,
  ) => Promise<{
    transport: CustomApiTransport;
    release: () => void;
    generation: Omit<CustomGeneration, "context">;
  }>,
  /**
   * Every failed turn the caller did not cancel, with its translated error;
   * local failures arrive too, so the owner picks the classes it acts on.
   */
  refused?: (error: CustomApiError) => void,
): StreamFunction<string, SimpleStreamOptions> {
  return (model, context, options) => {
    const stream = createAssistantMessageEventStream();
    const run = async () => {
      let release: (() => void) | undefined;
      try {
        const acquired = await acquire(model.id, options?.signal);
        release = acquired.release;
        await generateCustomApi(
          acquired.transport,
          {
            ...acquired.generation,
            maxOutput: Math.min(model.maxTokens, options?.maxTokens ?? model.maxTokens),
            context,
            provider: model.provider,
            cost: model.cost,
            reasoning: options?.reasoning,
            sessionId: options?.sessionId,
          },
          options?.signal,
          (event) => stream.push(event),
        );
      } catch (error) {
        const safe = error instanceof CustomApiError ? error : new CustomApiError("malformed");
        if (!options?.signal?.aborted) refused?.(safe);
        const unknown = Number.NaN;
        const message: AssistantMessage = {
          role: "assistant",
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [],
          timestamp: Date.now(),
          stopReason: options?.signal?.aborted ? "aborted" : "error",
          errorMessage: turnWords(safe),
          usage: {
            input: unknown,
            output: unknown,
            cacheRead: unknown,
            cacheWrite: unknown,
            totalTokens: unknown,
            cost: {
              input: unknown,
              output: unknown,
              cacheRead: unknown,
              cacheWrite: unknown,
              total: unknown,
            },
          },
        };
        stream.push({
          type: "error",
          reason: message.stopReason as "error" | "aborted",
          error: message,
        });
      } finally {
        release?.();
        stream.end();
      }
    };
    void run();
    return stream;
  };
}

/**
 * The words a failed turn records. A request the server refused with a 4xx
 * no other category names carries its status, as Pi's own clients' words do,
 * so the crew reads it as a refusal: three alike hold the task as stuck at
 * its provider instead of retrying the same history forever (outside issue
 * #1393). The server's reason stays on the error, never in these words
 * (docs/custom-api.md, "P1: guarded transport").
 */
function turnWords(error: CustomApiError): string {
  const { category, status } = error;
  return category === "server" && status !== undefined && status >= 400 && status < 500
    ? // i18n-exempt: a provider failure's raw words, as Pi's own clients record them; the crew reads the status and its feed line comes from the catalog
      `The server refused the request (${status}).`
    : error.message;
}
