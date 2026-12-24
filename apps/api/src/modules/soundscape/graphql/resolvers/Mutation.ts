import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinUploadRateLimit } from "../../../../graphql/rateLimitGuard";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignSoundscapeManager } from "../../../campaignMembers/graphql/guards";
import {
  requireAudioTrackManager,
  requireSoundscapeChannelManager,
} from "../guards";
import { publishSoundscape } from "./publishSoundscape";

export const Mutation = {
  uploadAudioTrack: async (
    _parent: unknown,
    args: {
      campaignId: string;
      file: File;
      durationSeconds: number;
      name?: string | null;
    },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      await requireCampaignSoundscapeManager(context, args.campaignId);
      // Shared with every other upload in the app (scope: "upload"), not a
      // bucket of its own — a caller who can flood one endpoint can flood
      // any of them.
      await requireWithinUploadRateLimit(context, currentUser.Id.toString());

      return await context.audioTrackService.uploadTrack({
        campaignId: args.campaignId,
        file: args.file,
        durationSeconds: args.durationSeconds,
        name: args.name,
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  // Both mutations below load the track FIRST and guard on its own
  // campaignId. Taking a campaignId from the caller alongside the id would
  // let a Storyteller in campaign A rename or delete a track in campaign B
  // by naming their own campaign.
  renameAudioTrack: async (
    _parent: unknown,
    args: { id: string; name: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const track = await context.audioTrackService.getTrack(args.id);
      await requireAudioTrackManager(context, track);

      return await context.audioTrackService.renameTrack(args.id, args.name);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteAudioTrack: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const track = await context.audioTrackService.getTrack(args.id);
      await requireAudioTrackManager(context, track);

      // Before the track, so the mix can be published. The FK cascades too,
      // but a cascade fires inside the database and tells nobody — every
      // listening client would keep a channel pointing at a deleted file.
      await context.soundscapeService.removeChannelsForTrack(args.id);

      await context.audioTrackService.deleteTrack(args.id);

      // Always, not only when the purge above removed something: an add that
      // committed between that purge and the delete (which takes the mix's
      // lock) had its channel removed by the cascade, and that removal is
      // otherwise announced to nobody. A republish of an unchanged mix is a
      // harmless no-op for every client's reconcile.
      await publishSoundscape(context, track.CampaignId);

      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  addSoundscapeChannel: async (
    _parent: unknown,
    args: {
      input: {
        campaignId: string;
        source: "UPLOAD" | "YOUTUBE";
        trackId?: string | null;
        videoId?: string | null;
        label?: string | null;
        mixVolume?: number | null;
        loop?: boolean | null;
      };
    },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      await requireCampaignSoundscapeManager(context, args.input.campaignId);
      await context.soundscapeService.addChannel(args.input);

      return await publishSoundscape(context, args.input.campaignId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateSoundscapeChannel: async (
    _parent: unknown,
    args: {
      input: {
        id: string;
        mixVolume?: number | null;
        loop?: boolean | null;
        label?: string | null;
      };
    },
    context: GraphQLContext,
  ) => {
    try {
      const channel = await requireSoundscapeChannelManager(
        context,
        args.input.id,
      );
      await context.soundscapeService.updateChannel(args.input.id, args.input);

      return await publishSoundscape(context, channel.CampaignId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  playSoundscapeChannel: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      const channel = await requireSoundscapeChannelManager(context, args.id);
      await context.soundscapeService.playChannel(args.id);

      return await publishSoundscape(context, channel.CampaignId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  pauseSoundscapeChannel: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      const channel = await requireSoundscapeChannelManager(context, args.id);
      await context.soundscapeService.pauseChannel(args.id);

      return await publishSoundscape(context, channel.CampaignId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  seekSoundscapeChannel: async (
    _parent: unknown,
    args: { id: string; positionSeconds: number },
    context: GraphQLContext,
  ) => {
    try {
      const channel = await requireSoundscapeChannelManager(context, args.id);
      await context.soundscapeService.seekChannel(
        args.id,
        args.positionSeconds,
      );

      return await publishSoundscape(context, channel.CampaignId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  removeSoundscapeChannel: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      const channel = await requireSoundscapeChannelManager(context, args.id);
      await context.soundscapeService.removeChannel(args.id);

      return await publishSoundscape(context, channel.CampaignId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  clearSoundscape: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      await requireCampaignSoundscapeManager(context, args.campaignId);
      await context.soundscapeService.clearMix(args.campaignId);

      return await publishSoundscape(context, args.campaignId);
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
