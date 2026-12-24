export {
  createCampaignOSServer,
  allTools,
  toolsFor,
  allResources,
  allPrompts,
} from "./server";
export type { CreateServerOptions } from "./server";
export { VERSION } from "./version";
export { CampaignOSClient } from "./client/CampaignOSClient";
export { CampaignOSError } from "./client/errors";
/**
 * Every GraphQL document this server sends, exported so apps/api can run its
 * own production validation rules (cost, depth, fragment, occurrence) over
 * them — this package only has the schema, not those rules.
 */
export * as operations from "./client/operations";
export { NotFoundError } from "./errors";
export { resolveImage } from "./images/resolveImage";
export type { ResolveImageOptions } from "./images/resolveImage";
export { detectImageType, MAX_IMAGE_BYTES } from "./images/magicBytes";
export {
  campaignUri,
  entityUri,
  eventUri,
  noteUri,
  sessionUri,
} from "./resources/uris";
export type { ToolDefinition, ToolContext } from "./tools/types";
export type { ResourceDefinition } from "./resources/types";
export type { PromptDefinition } from "./prompts/types";
