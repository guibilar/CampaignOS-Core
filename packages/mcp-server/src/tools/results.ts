import { compact } from "./shape";
import type { ResourceLink } from "./types";

/**
 * Builds a `resource_link` content block.
 *
 * Lives beside `ResourceLink` rather than inside the read-tools file that first
 * needed it, since a write tool that wants to point at what it just created has
 * the same need and should not have to import from `readTools`.
 */
export function link(
  uri: string,
  name: string,
  description?: string,
): ResourceLink {
  return compact({
    type: "resource_link" as const,
    uri,
    name,
    description,
    mimeType: "application/json",
  });
}
