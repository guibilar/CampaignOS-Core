import type { ZodRawShape } from "zod";

import type { CampaignOSClient } from "../client/CampaignOSClient";
import type { ResolveImageOptions } from "../images/resolveImage";
import type { InlineImage } from "../images/readBack";

export interface ToolContext {
  client: CampaignOSClient;
  /**
   * Everything image resolution needs, carried whole rather than re-spelled
   * field by field.
   *
   * It used to be two loose properties here (`allowedRoots`,
   * `allowRemoteImages`) that each upload tool copied into a fresh options
   * literal. That cost a bug: `ResolveImageOptions` also carries `fetchImpl`,
   * and because the literals were hand-written, nobody added it — an embedder
   * supplying a controlled `fetch` got it honoured for GraphQL and silently
   * bypassed for the outbound image fetch, which is the traffic that actually
   * leaves the deployment. Passing the object through means the next option
   * added cannot be forgotten at three call sites.
   */
  images: ResolveImageOptions;
}

/**
 * A pointer to something readable at a `campaign://` URI.
 *
 * Emitted as its own content block rather than only as a string in the JSON
 * because that is the form a host can act on — render as an attachable chip,
 * offer to pin, resolve on click. A URI buried in a JSON field is just
 * characters.
 */
export interface ResourceLink {
  type: "resource_link";
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface ToolResultContent {
  /** Structured payload, serialized as JSON text for the model. */
  data: unknown;
  /** Images to attach alongside the JSON, when the caller asked for them. */
  images?: InlineImage[];
  /**
   * Links to attach alongside the JSON.
   *
   * Detail tools set this for the record they fetched. List tools do not: a
   * search returning twenty-five link blocks would bury the payload it was
   * asked for, so a list carries its URIs inside the records instead.
   */
  links?: ResourceLink[];
}

export interface ToolDefinition<Shape extends ZodRawShape = ZodRawShape> {
  name: string;
  title: string;
  description: string;
  inputSchema: Shape;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    /**
     * Whether the tool touches state outside this system. Always false here:
     * every tool talks to one CampaignOS deployment, even the ones that fetch
     * an image by URL — that fetch is an input, not an effect.
     */
    openWorldHint: boolean;
  };
  handler(
    args: Record<string, unknown>,
    context: ToolContext,
  ): Promise<ToolResultContent>;
  /**
   * Set on the upload tools: they read an image from a local path or a URL,
   * so a server with neither source enabled does not register them.
   */
  needsImageSource?: boolean;
}
