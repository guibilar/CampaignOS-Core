import type { ZodRawShape } from "zod";

import type { ResourceContext } from "../resources/types";

export type PromptContext = ResourceContext;

export type PromptContent =
  | { type: "text"; text: string }
  | {
      type: "resource";
      resource: { uri: string; mimeType: string; text: string };
    };

export interface PromptMessage {
  role: "user" | "assistant";
  content: PromptContent;
}

export interface PromptDefinition<Shape extends ZodRawShape = ZodRawShape> {
  name: string;
  title: string;
  description: string;
  /**
   * All arguments are strings — that is what the protocol carries. Anything
   * that is really a date or an id is parsed and validated in the builder,
   * where a bad value can be explained rather than silently coerced.
   */
  argsSchema: Shape;
  build(
    args: Record<string, string | undefined>,
    context: PromptContext,
  ): Promise<PromptMessage[]>;
}
