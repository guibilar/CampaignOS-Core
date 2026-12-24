import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import {
  requireCampaignMember,
  requireCampaignSoundscapeManager,
} from "../../../campaignMembers/graphql/guards";
import {
  MAX_LIBRARY_BYTES,
  MAX_TRACKS_PER_CAMPAIGN,
} from "../../application/AudioTrackService";
import { toSoundscapeView } from "./publishSoundscape";

export const Query = {
  // Membership only, unlike counters: the library is not Storyteller prep,
  // it is what the whole table is listening to.
  campaignAudioTracks: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignMember(context, args.campaignId);
      return await context.audioTrackService.listByCampaign(args.campaignId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  campaignAudioLibraryUsage: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignSoundscapeManager(context, args.campaignId);
      const usage = await context.audioTrackService.usageForCampaign(
        args.campaignId,
      );

      // The caps travel with the figures so a client can render "3 of 50"
      // without hardcoding a number that only the server actually enforces.
      return {
        ...usage,
        maxTracks: MAX_TRACKS_PER_CAMPAIGN,
        maxBytes: MAX_LIBRARY_BYTES,
      };
    } catch (error) {
      toGraphQLError(error);
    }
  },

  // Membership only. An empty mix is a real answer, not a missing one, so
  // this always returns a Soundscape rather than null.
  campaignSoundscape: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignMember(context, args.campaignId);

      return toSoundscapeView(
        args.campaignId,
        await context.soundscapeService.listChannels(args.campaignId),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
