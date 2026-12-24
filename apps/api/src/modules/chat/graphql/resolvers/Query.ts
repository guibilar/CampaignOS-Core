import { type CampaignMember, ValidationError } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import {
  type SealedCursorScope,
  sealCursor,
  unsealCursor,
} from "../../../../graphql/sealedCursor";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import {
  CHAT_SYNC_SKEW_MS,
  type ChatViewer,
} from "../../application/ChatMessageService";

// Taken before the read and backed off — see CHAT_SYNC_SKEW_MS. Handing out
// the time the read *finished* put a late-committing row behind the next
// catch-up's `since`, and it was never fetched.
function syncPointBeforeRead(): string {
  return new Date(Date.now() - CHAT_SYNC_SKEW_MS).toISOString();
}

function viewerOf(membership: CampaignMember): ChatViewer {
  return { userId: membership.UserId.toString(), role: membership.Role };
}

export const Query = {
  campaignChatMessages: async (
    _parent: unknown,
    args: { campaignId: string; before?: string | null; limit?: number | null },
    context: GraphQLContext,
  ) => {
    try {
      const syncedAt = syncPointBeforeRead();
      const membership = await requireCampaignMember(context, args.campaignId);

      // The cursor is either a plain position or one this feed sealed for
      // the same campaign and viewer (graphql/sealedCursor.ts).
      const cursorScope: SealedCursorScope = {
        feed: "chat",
        campaignId: args.campaignId,
        viewerId: membership.UserId.toString(),
      };
      const before = args.before
        ? unsealCursor(args.before, cursorScope)
        : args.before;
      if (before === null && args.before) {
        throw new ValidationError("Malformed chat cursor.");
      }

      // Filtering, refilling and what `hasMore` may say all live in the
      // service (ChatMessageService.listVisibleCampaignMessages).
      const page = await context.chatMessageService.listVisibleCampaignMessages(
        args.campaignId,
        viewerOf(membership),
        before,
        {
          limit: args.limit,
          onRowsExamined: (rows) => context.executionBudget?.spend(rows),
        },
      );

      return {
        messages: page.messages,
        hasMore: page.hasMore,
        // A position inside a run of messages the viewer may not read goes
        // out sealed: progress without disclosure.
        nextCursor: !page.resume
          ? null
          : page.resume.mustSeal
            ? sealCursor(page.resume.cursor, cursorScope)
            : page.resume.cursor,
        syncedAt,
      };
    } catch (error) {
      toGraphQLError(error);
    }
  },

  campaignChatMessagesSince: async (
    _parent: unknown,
    args: { campaignId: string; after: string; limit?: number | null },
    context: GraphQLContext,
  ) => {
    try {
      const syncedAt = syncPointBeforeRead();
      const membership = await requireCampaignMember(context, args.campaignId);

      const page =
        await context.chatMessageService.listVisibleCampaignMessagesSince(
          args.campaignId,
          viewerOf(membership),
          args.after,
          {
            limit: args.limit,
            onRowsExamined: (rows) => context.executionBudget?.spend(rows),
          },
        );

      return {
        messages: page.messages,
        hasMore: page.hasMore,
        // A catch-up is never paged onwards — `hasMore` here means "reload
        // from the top" — so there is no next position to hand out.
        nextCursor: null,
        syncedAt,
      };
    } catch (error) {
      toGraphQLError(error);
    }
  },

  campaignChatRevisionsSince: async (
    _parent: unknown,
    args: { campaignId: string; since: string; limit?: number | null },
    context: GraphQLContext,
  ) => {
    try {
      const syncedAt = syncPointBeforeRead();
      const membership = await requireCampaignMember(context, args.campaignId);

      const since = new Date(args.since);

      // A malformed `since` would become an Invalid Date and compare false
      // against everything, which fails as silence — the client would be told
      // nothing changed and keep showing withdrawn text. Rejected loudly
      // instead. So is one outside the years a timestamp column holds, which
      // reached Postgres as a range error and came back a masked 500.
      if (
        Number.isNaN(since.getTime()) ||
        since.getUTCFullYear() < 0 ||
        since.getUTCFullYear() > 9999
      ) {
        throw new ValidationError("`since` must be an ISO-8601 timestamp.");
      }

      const page =
        await context.chatMessageService.listVisibleCampaignRevisionsSince(
          args.campaignId,
          viewerOf(membership),
          since,
          {
            limit: args.limit,
            onRowsExamined: (rows) => context.executionBudget?.spend(rows),
          },
        );

      return {
        messages: page.messages,
        hasMore: page.hasMore,
        nextCursor: null,
        syncedAt,
      };
    } catch (error) {
      toGraphQLError(error);
    }
  },

  unreadChatCount: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);

      // The count goes through the same visibility filter the feed does —
      // see ChatMessageService.countUnread for why counting raw rows would
      // be the refill loop's oracle arriving through a different door.
      return await context.chatMessageService.countUnread(
        args.campaignId,
        membership.UserId.toString(),
        membership.Role,
        // Up to 25 pages are read to produce one number; charge them.
        (rows) => context.executionBudget?.spend(rows),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
