import { ApiTokenService } from "../modules/apiToken/application/ApiTokenService";
import { PrismaApiTokenRepository } from "../modules/apiToken/infrastructure/PrismaApiTokenRepository";
import { OAuthService } from "../modules/oauth/application/OAuthService";
import { PrismaUserRepository } from "@campaignos/database";
import {
  PrismaOAuthAuthorizationCodeRepository,
  PrismaOAuthClientRepository,
} from "../modules/oauth/infrastructure/PrismaOAuthRepositories";

/**
 * Its own module for the same reason rateLimiterInstance.ts is: the OAuth
 * HTTP routes and the consent resolvers both need this service, and neither
 * should have to import context.ts's entire service graph to get it.
 */
export const oauthService = new OAuthService(
  new PrismaOAuthClientRepository(),
  new PrismaOAuthAuthorizationCodeRepository(),
  new ApiTokenService(new PrismaApiTokenRepository()),
  new PrismaUserRepository(),
  // A replayed code's token is revoked by the service itself, with no
  // resolver around it to publish — so the revocation is wired here.
  //
  // Imported lazily: pubsub.ts pulls in every channel codec and through them
  // most repositories, which is exactly the graph this module exists to keep
  // out of the OAuth routes' imports. By the time a code can be replayed the
  // server has long since loaded it, so this resolves the same singleton.
  (userId) => {
    void Promise.all([import("./liveOperations"), import("./pubsub")])
      .then(([{ publishSessionsRevoked }, { pubSub }]) =>
        publishSessionsRevoked({ pubSub }, userId),
      )
      .catch((error: unknown) => {
        console.error("Couldn't publish an OAuth token revocation:", error);
      });
  },
);
