-- The token an authorization code was redeemed for, so a replay of the spent
-- code can revoke it (RFC 6749 §4.1.2). Nullable: unredeemed codes, and codes
-- redeemed before this column existed, have none.
ALTER TABLE "OAuthAuthorizationCode" ADD COLUMN "issuedTokenId" TEXT;
