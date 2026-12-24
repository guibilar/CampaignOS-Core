/**
 * What a token is allowed to do, orthogonal to who its owner is.
 *
 * A token never grants more than its owner already has — the campaign role
 * matrix still decides that. This narrows the owner's own permissions down,
 * so a credential pasted into a third-party client (an MCP server, a script)
 * can be handed out without also handing out the ability to rewrite a
 * campaign.
 */
export enum ApiTokenScope {
  READ_ONLY = "READ_ONLY",
  READ_WRITE = "READ_WRITE",
}
