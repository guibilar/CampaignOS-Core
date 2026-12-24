import type { ToolContext } from "../tools/types";

/**
 * Resources run against the same credential-bound client the tools do.
 *
 * That is the whole authorization story: a resource read is a GraphQL query
 * with the caller's token on it, so every resolver guard and visibility
 * filter applies exactly as it would to the equivalent tool call. A
 * `campaign://` URI is a caller-supplied string and is never treated as
 * evidence of anything.
 */
export type ResourceContext = ToolContext;

export interface ResourceListing {
  uri: string;
  name: string;
  description?: string;
}

export interface ResourceDefinition {
  name: string;
  title: string;
  description: string;
  uriTemplate: string;
  mimeType: string;
  /**
   * Enumerates concrete URIs for `resources/list`.
   *
   * Only defined where enumeration is bounded by something the caller already
   * has. Left undefined for the per-record templates: listing every entity in
   * every campaign is an unbounded fan-out to answer a question nobody asked.
   */
  list?: (context: ResourceContext) => Promise<ResourceListing[]>;
  /** Suggests values for a template variable, keyed by variable name. */
  complete?: Record<
    string,
    (value: string, context: ResourceContext) => Promise<string[]>
  >;
  /** Resolves a filled-in template to the payload served at that URI. */
  read(
    variables: Record<string, string | string[]>,
    context: ResourceContext,
  ): Promise<unknown>;
}
