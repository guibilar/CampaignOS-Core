import type { SearchHit as DomainSearchHit } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";

export const SearchHit = {
  // Resolved lazily and only for the two authored types, exactly as
  // ChatMessage.author is: a display name is a lookup, and a client rendering
  // an entity or event hit never asks for one.
  //
  // Safe to expose without a further check because reaching this field means
  // the hit itself survived SearchService's filter — and a note or message
  // this viewer may read is one whose author they may know.
  author: (hit: DomainSearchHit, _args: unknown, context: GraphQLContext) =>
    hit.authorUserId === null
      ? null
      : context.requestCache.getMembership(hit.campaignId, hit.authorUserId),
  updatedAt: (hit: DomainSearchHit) => hit.updatedAt.toISOString(),
};
