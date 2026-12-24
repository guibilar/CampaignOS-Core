import type { ApiToken as DomainApiToken } from "@campaignos/domain";

/**
 * Note what is absent: there is no `tokenHash` field and no `token` field.
 * The plaintext is returned by createApiToken alone (via CreatedApiToken),
 * and the hash never leaves the server at all.
 */
export const ApiToken = {
  id: (token: DomainApiToken) => token.Id.toString(),
  name: (token: DomainApiToken) => token.Name,
  scope: (token: DomainApiToken) => token.Scope,
  campaignIds: (token: DomainApiToken) => [...token.CampaignIds],
  expiresAt: (token: DomainApiToken) => token.ExpiresAt?.toISOString() ?? null,
  isExpired: (token: DomainApiToken) => token.isExpired(),
  lastUsedAt: (token: DomainApiToken) =>
    token.LastUsedAt?.toISOString() ?? null,
  revokedAt: (token: DomainApiToken) => token.RevokedAt?.toISOString() ?? null,
  createdAt: (token: DomainApiToken) => token.CreatedAt.toISOString(),
  clientId: (token: DomainApiToken) => token.ClientId?.toString() ?? null,
};
