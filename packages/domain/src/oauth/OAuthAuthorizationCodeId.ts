import { Id } from "../shared/Id";

export type OAuthAuthorizationCodeId = Id<"OAuthAuthorizationCode">;

export const OAuthAuthorizationCodeId = {
  create: (): OAuthAuthorizationCodeId => Id.create<"OAuthAuthorizationCode">(),
  fromString: (value: string): OAuthAuthorizationCodeId =>
    Id.fromString<"OAuthAuthorizationCode">(value),
};
