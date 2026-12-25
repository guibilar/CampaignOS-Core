import { imageSize } from "image-size";
import { drawnImageDimensions } from "../../../../shared/drawnImageDimensions";
import { ValidationError } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import type { UploadableFile } from "../../../entities/infrastructure/LocalImageStore";
import { MAX_BYTES } from "../../../entities/infrastructure/LocalImageStore";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinUploadRateLimit } from "../../../../graphql/rateLimitGuard";
import { requireCampaignRole } from "../../../campaignMembers/graphql/guards";

export const Mutation = {
  setCampaignThemePreset: async (
    _parent: unknown,
    args: { campaignId: string; presetKey: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignRole(
        context,
        args.campaignId,
        "MANAGE_CAMPAIGN_SETTINGS",
      );
      return await context.campaignThemeService.setPreset(
        args.campaignId,
        args.presetKey,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  setCampaignTimerSoundStyle: async (
    _parent: unknown,
    args: { campaignId: string; timerSoundKey: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignRole(
        context,
        args.campaignId,
        "MANAGE_CAMPAIGN_SETTINGS",
      );
      return await context.campaignThemeService.setTimerSoundKey(
        args.campaignId,
        args.timerSoundKey,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  uploadCampaignBackgroundImage: async (
    _parent: unknown,
    args: { campaignId: string; file: File },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignRole(
        context,
        args.campaignId,
        "MANAGE_CAMPAIGN_SETTINGS",
      );
      await requireWithinUploadRateLimit(context, membership.UserId.toString());

      // Before arrayBuffer(), not after: reading first would materialize the
      // whole upload in the heap and only then let LocalImageStore.save
      // decide it was too big. Mirror the store's MAX_BYTES check with the
      // identical error so an oversize file is rejected before it is read.
      if (args.file.size > MAX_BYTES) {
        throw new ValidationError(
          "File size exceeds the maximum limit of 5MB.",
        );
      }

      // Read the upload stream exactly once, then hand callers a
      // replayable in-memory view of it — LocalImageStore.save() also
      // calls file.arrayBuffer() internally, and a graphql-yoga Upload's
      // underlying stream can't be read twice.
      const arrayBuffer = await args.file.arrayBuffer();
      let dimensions: {
        width?: number;
        height?: number;
        orientation?: number;
      };
      try {
        dimensions = imageSize(new Uint8Array(arrayBuffer));
      } catch {
        throw new ValidationError("Unable to read the image's dimensions.");
      }
      if (!dimensions.width || !dimensions.height) {
        throw new ValidationError("Unable to read the image's dimensions.");
      }
      const { width, height } = drawnImageDimensions({
        width: dimensions.width,
        height: dimensions.height,
        orientation: dimensions.orientation,
      });

      const bufferedFile: UploadableFile = {
        name: args.file.name,
        type: args.file.type,
        // The real length of what was read, not args.file.size, so the
        // store's own size check measures the bytes it is about to write.
        size: arrayBuffer.byteLength,
        arrayBuffer: async () => arrayBuffer,
      };
      return await context.imageStorage.saveAndCommit(
        args.campaignId,
        bufferedFile,
        (url, sizeBytes) =>
          context.campaignThemeService.uploadBackgroundImage({
            campaignId: args.campaignId,
            url,
            fileName: args.file.name,
            mimeType: args.file.type,
            sizeBytes,
            width,
            height,
          }),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteCampaignBackgroundImage: async (
    _parent: unknown,
    args: { campaignId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignRole(
        context,
        args.campaignId,
        "MANAGE_CAMPAIGN_SETTINGS",
      );
      await context.campaignThemeService.deleteBackgroundImage(args.campaignId);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
