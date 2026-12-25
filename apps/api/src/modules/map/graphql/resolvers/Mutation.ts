import { imageSize } from "image-size";
import { MapVisibility, ValidationError } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import type { UploadableFile } from "../../../entities/infrastructure/LocalImageStore";
import {
  MAX_BYTES,
  assertImageDimensionsWithinLimits,
} from "../../../entities/infrastructure/LocalImageStore";

// Mirrors MAX_GEOMETRY_JSON_LENGTH in @campaignos/domain's Territory: the raw
// geometry string is capped here, before JSON.parse, so a multi-megabyte blob
// is rejected without being parsed and heap-materialized. Kept identical to
// the domain's own re-stringified check, so nothing that clears this gate is
// later rejected there for size.
const MAX_GEOMETRY_JSON_LENGTH = 50_000;
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinUploadRateLimit } from "../../../../graphql/rateLimitGuard";
import {
  requireCampaignBroadcaster,
  requireCampaignWriter,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";
import {
  requireMapWriter,
  requireMarkerWriter,
  requireTerritoryWriter,
} from "../guards";
import { resolveViewportSyncTargets } from "../../application/ViewportSyncTargetResolver";

export interface CreateMarkerInput {
  visibility?: MapVisibility;
  campaignId: string;
  mapId: string;
  entityId?: string | null;
  name: string;
  lat: number;
  lng: number;
  description?: string | null;
}

export interface UpdateMarkerInput {
  visibility?: MapVisibility;
  id: string;
  entityId?: string | null;
  name?: string;
  lat?: number;
  lng?: number;
  description?: string | null;
}

export interface CreateTerritoryInput {
  visibility?: MapVisibility;
  campaignId: string;
  mapId: string;
  entityId?: string | null;
  name: string;
  type: string;
  geometry: string;
  description?: string | null;
}

export interface UpdateTerritoryInput {
  visibility?: MapVisibility;
  id: string;
  entityId?: string | null;
  name?: string;
  type?: string;
  geometry?: string;
  description?: string | null;
}

// geometry travels the wire as a JSON-encoded string (see Territory.graphql
// — no custom scalars in this schema), so it needs parsing at this boundary,
// same as workspace/graphql/resolvers/Mutation.ts does for layout.
function parseGeometry(value: string): Record<string, unknown> {
  // Reject on the raw string length before JSON.parse: a multi-megabyte blob
  // would otherwise be fully parsed (and heap-materialized) only for
  // Territory's re-stringified size check to throw it away. The cap is the
  // same MAX_GEOMETRY_JSON_LENGTH the domain enforces, so nothing that clears
  // this gate is later rejected for size.
  if (value.length > MAX_GEOMETRY_JSON_LENGTH) {
    throw new ValidationError('"geometry" is too large.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new ValidationError('"geometry" is not valid JSON.');
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ValidationError('"geometry" must be a JSON object.');
  }

  return parsed as Record<string, unknown>;
}

export interface ForceSyncViewportInput {
  campaignId: string;
  mapId: string;
  center: { lat: number; lng: number };
  zoom: number;
  target: { allPlayers: boolean; userIds: string[] };
}

// Reads a graphql-yoga Upload stream exactly once and hands back a
// replayable in-memory view of it, plus its pixel dimensions — shared by
// uploadMapImage here (LocalImageStore.save() also calls
// file.arrayBuffer() internally, and the underlying stream can't be read
// twice).
async function readUploadedImage(file: File) {
  // Before arrayBuffer(), not after: reading first would materialize the
  // whole upload in the heap and only then let LocalImageStore.save decide it
  // was too big. Mirror the store's own MAX_BYTES check with the identical
  // error so an oversize file is rejected here, before it is ever read.
  if (file.size > MAX_BYTES) {
    throw new ValidationError("File size exceeds the maximum limit of 5MB.");
  }

  const arrayBuffer = await file.arrayBuffer();
  let dimensions: { width?: number; height?: number; orientation?: number };
  try {
    dimensions = imageSize(new Uint8Array(arrayBuffer));
  } catch {
    throw new ValidationError("Unable to read the image's dimensions.");
  }
  if (!dimensions.width || !dimensions.height) {
    throw new ValidationError("Unable to read the image's dimensions.");
  }
  // Before the dimensions become the map's coordinate space. The store checks
  // the same limits again on save; failing here keeps the error ahead of
  // anything else this upload would do.
  assertImageDimensionsWithinLimits(dimensions.width, dimensions.height);

  // The map's coordinate space is the picture as browsers draw it, and they
  // honour EXIF orientation: a phone photo stored as 4032x3024 with
  // orientation 6 or 8 renders as 3024x4032. The raw dimensions would squash
  // it into the wrong bounds. Orientations 5-8 are the quarter turns.
  const quarterTurned =
    dimensions.orientation !== undefined &&
    dimensions.orientation >= 5 &&
    dimensions.orientation <= 8;
  const width = quarterTurned ? dimensions.height : dimensions.width;
  const height = quarterTurned ? dimensions.width : dimensions.height;

  const bufferedFile: UploadableFile = {
    name: file.name,
    type: file.type,
    // The real length of what was read, not file.size, so the store's own
    // size check measures the bytes it is about to write.
    size: arrayBuffer.byteLength,
    arrayBuffer: async () => arrayBuffer,
  };

  return { bufferedFile, width, height };
}

export const Mutation = {
  createMarker: async (
    _parent: unknown,
    args: { input: CreateMarkerInput },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignWriter(context, args.input.campaignId);
      return await context.markerService.createMarker(args.input);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateMarker: async (
    _parent: unknown,
    args: { input: UpdateMarkerInput },
    context: GraphQLContext,
  ) => {
    try {
      await requireMarkerWriter(context, args.input.id);
      return await context.markerService.updateMarker(args.input);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteMarker: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireMarkerWriter(context, args.id);
      await context.markerService.deleteMarker(args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  createTerritory: async (
    _parent: unknown,
    args: { input: CreateTerritoryInput },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignWriter(context, args.input.campaignId);
      return await context.territoryService.createTerritory({
        ...args.input,
        geometry: parseGeometry(args.input.geometry),
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateTerritory: async (
    _parent: unknown,
    args: { input: UpdateTerritoryInput },
    context: GraphQLContext,
  ) => {
    try {
      await requireTerritoryWriter(context, args.input.id);
      return await context.territoryService.updateTerritory({
        ...args.input,
        geometry:
          // A null passes through, for the service to refuse by name.
          args.input.geometry == null
            ? args.input.geometry
            : parseGeometry(args.input.geometry),
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteTerritory: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireTerritoryWriter(context, args.id);
      await context.territoryService.deleteTerritory(args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  createMap: async (
    _parent: unknown,
    args: {
      campaignId: string;
      name: string;
      visibility?: MapVisibility | null;
    },
    context: GraphQLContext,
  ) => {
    try {
      await requireCampaignWriter(context, args.campaignId);
      return await context.mapService.createMap({
        campaignId: args.campaignId,
        name: args.name,
        visibility: args.visibility ?? undefined,
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  renameMap: async (
    _parent: unknown,
    args: { id: string; name: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireMapWriter(context, args.id);
      return await context.mapService.renameMap(args.id, args.name);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  setMapVisibility: async (
    _parent: unknown,
    args: { id: string; visibility: MapVisibility },
    context: GraphQLContext,
  ) => {
    try {
      await requireMapWriter(context, args.id);
      return await context.mapService.setMapVisibility(
        args.id,
        args.visibility,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteMap: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireMapWriter(context, args.id);
      await context.mapService.deleteMap(args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  uploadMapImage: async (
    _parent: unknown,
    args: { mapId: string; file: File },
    context: GraphQLContext,
  ) => {
    try {
      const { membership } = await requireMapWriter(context, args.mapId);
      await requireWithinUploadRateLimit(context, membership.UserId.toString());

      const { bufferedFile, width, height } = await readUploadedImage(
        args.file,
      );
      return await context.imageStorage.saveAndCommit(
        args.mapId,
        bufferedFile,
        (url) =>
          context.mapService.uploadImage({
            mapId: args.mapId,
            url,
            fileName: args.file.name,
            mimeType: args.file.type,
            sizeBytes: args.file.size,
            width,
            height,
          }),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  removeMapImage: async (
    _parent: unknown,
    args: { mapId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireMapWriter(context, args.mapId);
      return await context.mapService.removeImage(args.mapId);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  forceSyncViewport: async (
    _parent: unknown,
    args: { input: ForceSyncViewportInput },
    context: GraphQLContext,
  ) => {
    try {
      const broadcaster = await requireCampaignBroadcaster(
        context,
        args.input.campaignId,
      );
      // A scenario workspace has no players to sync; refusing here keeps the
      // push features consistent (forceOpenEventWindow, forceSyncMedia).
      await requirePlayableCampaign(context, args.input.campaignId);

      // The broadcaster is authorized for `campaignId`, not for whatever
      // `mapId` they name: without this a Storyteller could push another
      // campaign's map id to their own players. Also turns a nonexistent id
      // into NOT_FOUND here instead of a dead navigation on every client.
      const map = await context.mapService.getMap(args.input.mapId);

      if (map.CampaignId !== args.input.campaignId) {
        throw new ValidationError("Map does not belong to this campaign.");
      }

      // A hidden map would arrive as a dead jump — the targets can't load it
      // — and the push would announce its existence while it did. Revealing
      // the map is a deliberate step of its own.
      if (map.Visibility !== MapVisibility.PUBLIC) {
        throw new ValidationError(
          "Make this map visible to players before syncing it.",
        );
      }

      const members = await context.campaignMemberService.listMembers(
        args.input.campaignId,
      );
      const targetUserIds = resolveViewportSyncTargets(
        members,
        args.input.target,
      );

      context.pubSub.publish("forceSyncViewport", args.input.campaignId, {
        campaignId: args.input.campaignId,
        mapId: args.input.mapId,
        center: args.input.center,
        zoom: args.input.zoom,
        broadcasterId: broadcaster.UserId.toString(),
        targetUserIds,
      });

      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
