import { Id } from "../shared/Id";

export type OAuthClientId = Id<"OAuthClient">;

export const OAuthClientId = {
  create: (): OAuthClientId => Id.create<"OAuthClient">(),
  fromString: (value: string): OAuthClientId =>
    Id.fromString<"OAuthClient">(value),
};
