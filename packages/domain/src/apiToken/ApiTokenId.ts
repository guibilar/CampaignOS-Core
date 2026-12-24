import { Id } from "../shared/Id";

export type ApiTokenId = Id<"ApiToken">;

export const ApiTokenId = {
  create: (): ApiTokenId => Id.create<"ApiToken">(),
  fromString: (value: string): ApiTokenId => Id.fromString<"ApiToken">(value),
};
